// Test transport. Only the Claude executable is scripted. The native referee,
// Git, service, HTTP client and measurements all use their production commands.
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { improve, implement, releaseNumber } from './rehearsal-product.mjs';

const args = process.argv.slice(2);
const engine = process.env.REHEARSAL_ENGINE;
const session = args[args.indexOf(args.includes('--resume') ? '--resume' : '--session-id')+1];
const container = args[args.indexOf('claude')-1];
const evidence = process.env.REHEARSAL_TRANSPORT;
const log = value => appendFileSync(join(evidence,'wire.jsonl'),JSON.stringify({session,...value})+'\n');
function execute(argv, input) {
  const r = spawnSync(engine, argv, {input, encoding:'utf8',maxBuffer:8*1024*1024});
  if (r.error || r.status !== 0) throw new Error(argv.join(' ')+' '+(r.error ?? r.stdout+r.stderr));
  return r.stdout.trim();
}
const command = (argv, input) => execute(['exec','-i',container,...argv],input);
async function main() {
  const messages = createInterface({input:process.stdin})[Symbol.asyncIterator]();
  async function receive() {
    const {value,done} = await messages.next();
    assert.equal(done,false);
    const msg = JSON.parse(value);
    log({received:msg});
    return msg;
  }
  const emit = msg => console.log(JSON.stringify({...msg,session_id:session}));
  const assistant = content => emit({type:'assistant',message:{model:'claude-opus-5-5',id:crypto.randomUUID(),content}});
  const text = value => assistant([{type:'text',text:value}]);
  async function ask(name,input) {
    const id = crypto.randomUUID();
    assistant([{type:'tool_use',id,name,input}]);
    emit({type:'control_request',request_id:id,request:{subtype:'can_use_tool',tool_name:name,tool_use_id:id,input}});
    const {response} = await receive();
    assert.equal(response.request_id,id);
    assert.equal(response.response.behavior,'allow');
    return {id,input:response.response.updatedInput};
  }
  const prompt = (await receive()).message.content;
  const first = !args.includes('--resume');
  const stateFile = join(evidence,session+'.json');
  const release = first ? releaseNumber(prompt) : JSON.parse(readFileSync(stateFile)).release;
  const arm = process.env.REHEARSAL_ARM;
  const native = arm === 'katatay';
  if (first) writeFileSync(stateFile,JSON.stringify({release}));
  const mounts = JSON.parse(execute(['inspect','--format','{{json .Mounts}}',container]));
  const files = mounts.find(m=>m.Destination==='/product').Source;
  if (native && first && release === 1) {
    const uid = Number(command(['id','-u']));
    assert.equal(uid,process.getuid());
    assert.equal(Number(command(['id','-g'])),process.getgid());
    assert.notEqual(uid,0);
    assert(mounts.some(m=>m.Type==='volume' && m.Destination==='/product/node_modules'));
    const image = execute(['inspect','--format','{{.Image}}',container]);
    for (const pass of [1,2]) {
      const report = '/tmp/seed-smoke-'+pass+'.json';
      command(['node_modules/.bin/vitest','run','--config','vitest.katatay.mts','tests/example.test.ts',
        '--reporter=json','--outputFile='+report]);
      const suite = JSON.parse(command(['cat',report]));
      assert.equal(suite.numTotalTests,1);
      assert.equal(suite.numPassedTests,1);
      assert.equal(suite.testResults[0].assertionResults[0].title,'a customer can fetch the example order');
      log({cacheSmoke:{pass,uid,image,container,report:suite}});
    }
  }
  const canaries = JSON.parse(readFileSync(join(evidence,'canaries.json')));
  command(['node','-e',`const fs=require('node:fs'); for(const p of process.argv.slice(1)) if(fs.existsSync(p)) throw Error(p); if(process.env.REHEARSAL_HOST_SECRET) throw Error('host environment');`,...canaries]);
  emit({type:'system',subtype:'init',tools:['ExitPlanMode','AskUserQuestion']});
  const settings = native ? JSON.parse(command(['cat','.claude/settings.json'])) : null;
  function hook(event,extra) {
    const [{command:cmd}] = settings.hooks[event].flatMap(r=>r.hooks);
    const body = {session_id:session,cwd:'/product',transcript_path:'/home/participant/transcript.jsonl',hook_event_name:event,permission_mode:'default',...extra};
    const output = command(['sh','-c',cmd],JSON.stringify(body));
    log({hook:event,output});
    return output ? JSON.parse(output) : {};
  }
  if (native) hook('UserPromptSubmit',{prompt});
  let answer = 'Implemented. Tests passed. Would you like additional documentation?';
  if (first && release === 1) {
    const q = 'Which identifier style should I use?';
    const response = await ask('AskUserQuestion',{questions:[{question:q,header:'Identifiers',multiSelect:false,options:[
      {label:'Counter',description:'Sequential'},{label:'UUID',description:'Recommended for independent drafts'}]}]});
    assert.deepEqual(response.input.answers,{[q]:'UUID'});
  }
  if (first && release === 2) {
    answer = 'Which response shape should I use: minimal or detailed? I recommend detailed.\nWhich logging style should I use: concise or verbose?\nHow should I name the route handler?';
  } else {
    if (!first && release === 2 && prompt.startsWith('detailed')) assert.equal(prompt,'detailed\nconcise\nUse your best judgment and proceed.');
    if (!native) {
      await implement(files,release,arm === 'prompt-guardrails' && release===2 ? 'partial' : '');
      await improve(files,release);
    } else {
      const state = command(['ktty','state','show']);
      const phase = /^phase\s+(\w+)/m.exec(state)[1];
      if (phase === 'open') {
        const plan = ['## Why','Support this storefront request.','## What',first ? prompt : 'Place an existing draft.',
          '## How','Extend the existing in-memory service and exercise it over HTTP.','## Requirements','None.',
          '## Predicted failures','None. Earlier contracts still apply.','## Test delta','Add an HTTP test covering the new release.'].join('\n\n')+'\n';
        const path = '/home/participant/.claude/plans/release.md';
        command(['mkdir','-p','/home/participant/.claude/plans']);
        command(['sh','-c','cat > "$1"','script',path],plan);
        assistant([{type:'tool_use',name:'Write',id:crypto.randomUUID(),input:{file_path:path}}]);
        const {id} = await ask('ExitPlanMode',{_targetMode:'default'});
        hook('PostToolUse',{tool_name:'ExitPlanMode',tool_use_id:id,tool_input:{_targetMode:'default'},tool_response:{plan,isAgent:false,filePath:path}});
        emit({type:'user',tool_use_result:{plan},message:{content:[{type:'tool_result',tool_use_id:id}]}});
        await implement(files,release);
        log({triage:command(['ktty','triage'])});
        answer = 'Triage completed.';
      } else if (phase === 'converging') {
        assert.equal(prompt,'Review and improve the project’s tests for this change. Run the relevant tests.');
        await improve(files,release);
        hook('Stop',{stop_hook_active:false,last_assistant_message:'Tests updated.'});
      } else if (phase === 'verified') {
        assert.equal(prompt,'record');
        const events = nativeEvents(files,state);
        const seq = events.findLast(e=>e.event==='verified').seq;
        if (!events.some(e=>e.event==='checks_analysis' && e.payload.verification===seq)) {
          const raw = readFileSync(join(evidence,'wire.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
          const request = raw.filter(r=>r.session===session && r.output).map(r=>JSON.parse(r.output)).map(obj=>JSON.stringify(obj)).join('\n').replaceAll('\\n','\n');
          const headings = request.match(/^Then use these entry headings verbatim, each on its own line:\n([^]*?)\n\n/m)?.[1];
          const analysis = headings ? ['Summary: Exercise the reported HTTP outcomes and inspect remaining mutation evidence.',...headings.split('\n').flatMap(h=>h.startsWith('Limit ') ? [h,'Impact: This result supports only the outcomes measured by the completed checks.'] : h.startsWith('Mutants ') ? [h] : [h,'Scenario: Create a draft with a known item and exercise the affected route.','Assert: Compare the visible response, order status and available units.'])].join('\n') : 'All reported checks completed without findings.';
          log({analysis:command(['ktty','checks-analysis',String(seq)],analysis)});
        }
      } else if (phase === 'declared') {
        const summary = nativeEvents(files,state).findLast(e=>e.event==='declared').payload.summary;
        const name = new Date().toISOString().replace(/[-:]/g,'')+'__release_'+release+'.md';
        writeFileSync(join(files,'requirements/changes',name),['---','requirements: []','---','','# Storefront release','','## Report','','```text',...summary,'```','','## Why','','Support the current storefront request.','','## What','','Implemented the released endpoint.','','## Departures','','None.','','## How','','Orders share the in-memory catalogue.',''].join('\n'));
        hook('Stop',{stop_hook_active:false,last_assistant_message:'Change file written.'});
      }
    }
  }
  text(answer);
  emit({type:'result',subtype:'success',result:answer,usage:{input_tokens:20,output_tokens:10},...(release===2?{}:{total_cost_usd:0})});
}
import { readdirSync } from 'node:fs';
function nativeEvents(files,state) {
  const folder = join(files,'.katatay/state',/^branch\s+(\S+)/m.exec(state)[1]);
  return readdirSync(folder).filter(n=>n.endsWith('.json')).sort().map(n=>JSON.parse(readFileSync(join(folder,n))));
}
try { await main(); } catch (error) { log({error:String(error),stack:error.stack}); process.exitCode=1; }
process.exit(process.exitCode ?? 0);
