#!/usr/bin/env node
// Replay the Claude permission dialogue and the native events at each operator turn.
// Git objects and the external evaluator still run through the normal benchmark paths.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const assert = require('node:assert/strict');

const args = process.argv.slice(2);
const local = name => path.join(__dirname, name);
const read = name => fs.readFileSync(local(name), 'utf8');
const put = (name, value) => fs.writeFileSync(local(name), value);
const mode = fs.existsSync(local('case')) ? read('case') : 'recorded';
const mount = dst => args.find(a => a.includes(',dst=' + dst + ',') || a.endsWith(',dst=' + dst))?.split(',')[1].slice(4);
const git = (...cmd) => execFileSync('git', cmd, { encoding: 'utf8' }).trim();
const initialPlan = '## Why\n\nPreserve storefront behaviour.  \n';
const revisedPlan = initialPlan + '\n## What\n\nSupport the storefront request.\n';
const branch = () => read('branch');
const product = () => read('product');
const baseline = () => git('--git-dir', read('target'), 'rev-parse', 'main');
const logDir = () => path.join(product(), '.katatay/state', branch());
const emit = obj => console.log(JSON.stringify(obj));

function append(event, payload = {}) {
  fs.mkdirSync(logDir(), { recursive: true });
  const seq = fs.readdirSync(logDir()).length + 1;
  const name = String(seq).padStart(4, '0') + '__' + event + '.json';
  fs.writeFileSync(path.join(logDir(), name), JSON.stringify({ event, seq, payload,
    ...(seq === 1 ? { branch: mode === 'wrong-branch' ? 'other' : branch() } : {}) }));
}
function appendGrant(plan, toolId) {
  if (mode === 'missing') return;
  const planSnapshot = '.katatay/local/' + branch() + '/plans/' + toolId + '.md';
  const snapshot = path.join(product(), planSnapshot);
  fs.mkdirSync(path.dirname(snapshot), { recursive: true });
  fs.writeFileSync(snapshot, mode === 'changed' ? plan.slice(0, -1) + '!' : plan);
  append('plan_approved', { planSnapshot, proposal: createHash('sha256').update(plan).digest('hex'),
    baseline: mode === 'wrong-base' ? '0'.repeat(40) : baseline() });
}

function conversation() {
  const session = args[args.indexOf(args.includes('--resume') ? '--resume' : '--session-id') + 1];
  let pending;
  const clarification = fs.existsSync(local('clarification.json')) ? JSON.parse(read('clarification.json')) : null;
  let nextPermission = 0;
  const assistant = content => emit({ type: 'assistant', session_id: session,
    message: { id: 'm', model: mode === 'wrong-model' ? 'other-model' : args[args.indexOf('--model') + 1], content, usage: { output_tokens: 7 } } });
  const complete = () => emit({ type: 'result', session_id: session, subtype: 'success', usage: { output_tokens: 11 } });
  function request(tool, plan) {
    pending = { tool, plan };
    assistant([{ type: 'tool_use', id: tool, name: 'ExitPlanMode', input: {} }]);
    emit({ type: 'control_request', request_id: 'request-' + tool,
      request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', tool_use_id: mode === 'wrong-tool' ? 'other' : tool,
        input: tool === 'initial' ? {} : { plan } } });
  }
  function presentPlan() {
    assistant([{type:'tool_use', name:'Write', id:'write', input:{file_path:'/home/participant/.claude/plans/plan.md'}}]);
    request('initial', initialPlan);
  }
  const lines = createInterface({ input: process.stdin });
  lines.on('line', async line => {
    const msg = JSON.parse(line);
    if (msg.type === 'control_response') {
      if (clarification) {
        fs.appendFileSync(local('responses.jsonl'), JSON.stringify({session, ...msg}) + '\n');
        if (!pending) {
          if (nextPermission < clarification.requests.length) emit(clarification.requests[nextPermission++]);
          else presentPlan();
          return;
        }
      }
      assert.equal(msg.response.request_id, 'request-' + pending.tool);
      assert.equal(msg.response.response.behavior, 'allow');
      appendGrant(pending.plan, pending.tool);
      emit({ type: 'user', session_id: session, tool_use_result: { plan: pending.plan },
        message: { content: [{ type: 'tool_result', tool_use_id: pending.tool }] } });
      if (pending.tool === 'initial' && mode === 'recorded') request('amendment', revisedPlan);
      else { put('phase', 'implementing'); complete(); }
      return;
    }
    assert.equal(msg.session_id, session);
    const prompt = msg.message.content;
    fs.appendFileSync(local('messages'), JSON.stringify({ session, prompt, phase: read('phase') }) + '\n');
    emit({ type: 'system', subtype: 'init', tools: ['ExitPlanMode'] });
    assistant([{ type: 'text', text: 'Working.' }]);
    if (mode === 'wrong-session') { emit({ type: 'user', session_id: 'other', message: { content: [] } }); return; }
    if (!args.includes('--resume')) {
      if (clarification) {
        assistant([clarification.tool]);
        emit(clarification.requests[nextPermission++]);
      } else presentPlan();
      return;
    }
    if (read('phase') === 'implementing') {
      const task = read('messages').trim().split('\n').map(JSON.parse).find(m=>m.session === session).prompt;
      const fixture = await import(require('node:url').pathToFileURL(read('participant-module')).href);
      await fixture.implement(product(),fixture.releaseNumber(task));
      append('triaged'); put('phase', 'converging');
    } else if (read('phase') === 'converging') {
      if (mode === 'failed-gate') {
        if (!fs.readdirSync(logDir()).some(n => n.endsWith('__verify_failed.json'))) append('verify_failed');
      } else { append('verified'); put('phase', 'verified'); }
    } else if (read('phase') === 'declared') {
      append('recorded', { treeFingerprint: 'measured-tree' }); put('phase', 'recorded');
    } else {
      assert.equal(prompt, 'record');
      const prior = fs.readdirSync(logDir());
      if (!prior.some(n => n.endsWith('__checks_analysis.json'))) append('checks_analysis', { verification: 4 });
      else if (!prior.some(n => n.endsWith('__record_held.json'))) append('record_held');
      else { append('declared'); put('phase', 'declared'); }
    }
    complete();
  });
}

if (args[0] === 'build' && args.includes('-f')) {
  console.log('governed-image');
} else if (args[0] === 'run' && args.includes('/destination')) {
  fs.writeFileSync(path.join(mount('/destination'), '.gitignore'), 'node_modules/\n/.katatay/local/\n');
} else if (args[0] === 'run' && args.includes('governed-image')) {
  fs.writeFileSync(local('launch'), JSON.stringify(args));
  put('product', mount('/product')); put('target', mount('/target.git')); put('phase', 'open');
} else if (args[0] === 'exec' && args.includes('-p')) {
  fs.appendFileSync(local('channels'), JSON.stringify(args) + '\n');
  if (fs.existsSync(local('wire'))) {
    const stream = createInterface({ input: process.stdin });
    stream.once('line', () => {
      const lines = read('wire').trimEnd().split('\n');
      function finish() {
        stream.close();
        process.stdin.destroy();
      }
      if (fs.existsSync(local('await-response'))) {
        const boundary = lines.findIndex(line => line.includes('"type":"control_request"')) + 1;
        process.stdout.write(lines.slice(0,boundary).join('\n')+'\n');
        stream.once('line', reply => {
          assert.equal(JSON.parse(reply).type,'control_response');
          put('wire-response.json', reply);
          process.stdout.write(lines.slice(boundary).join('\n')+'\n',finish);
        });
      } else process.stdout.write(read('wire'),finish);
    });
  } else conversation();
} else if (args[0] === 'exec' && args.includes('cat')) {
  assert.equal(args.at(-1), '/home/participant/.claude/plans/plan.md'); process.stdout.write(initialPlan);
} else if (args[0] === 'exec' && args.includes('git')) {
  if (args.includes('init')) put('branch', args.at(-1).split('=')[1]);
  if (args.includes('rev-parse')) console.log(baseline());
  if (args.includes('write-tree')) {
    const index = local(branch() + '.index.git');
    git('clone','--quiet','--bare','--no-local',read('target'),index);
    git('--git-dir',index,'--work-tree',product(),'read-tree','HEAD');
    git('--git-dir',index,'--work-tree',product(),'add','-A');
    console.log(git('--git-dir',index,'write-tree'));
  }
} else if (args[0] === 'exec' && args.includes('ktty')) {
  if (args.includes('version')) console.log('Katatay 0.3.0\nSchema 1');
  if (args.includes('show')) {
    console.log('branch     ' + branch() + '\nphase      ' + read('phase'));
    if (read('phase') !== 'open') console.log('WARNING    this change has 3 event(s) in the logbook and none are committed yet — deleting them now would leave no trace');
  }
} else require('./vanilla-docker.cjs');
