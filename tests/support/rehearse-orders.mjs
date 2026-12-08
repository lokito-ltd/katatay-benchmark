import { spawn, execFileSync } from 'node:child_process';
import { mkdir,mkdtemp,writeFile,readFile,readdir } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { root } from '../../src/process.ts';
import { evidenceRoot } from '../../src/bench.ts';
import { compareTrajectories } from '../../src/comparison.ts';

const parent = await mkdtemp(join(await evidenceRoot(),'rehearsal-'));
const store = join(parent,'http-orders-v1');
const engine = execFileSync('which',['docker'],{encoding:'utf8'}).trim();
console.log('Rehearsal evidence',parent);
const arms = ['vanilla','prompt-guardrails','katatay'];
async function run(arm) {
  const transport = join(parent,arm);
  await mkdir(transport);
  const canaries = ['future-release','private-assertions','other-trajectory','host-credential'].map(n=>join(transport,n));
  for (const p of canaries) await writeFile(p,crypto.randomUUID());
  await writeFile(join(transport,'canaries.json'),JSON.stringify(canaries));
  await writeFile(join(transport,'docker'),`#!/usr/bin/env node
const {spawnSync} = require('node:child_process');
const args = process.argv.slice(2);
const participant = args[0]==='exec' && args.includes('claude') && args.includes('-p');
const build = args[0]==='build' && !args.includes('-f') && !args.at(-1).endsWith('/development');
if (build && process.env.CLAUDE_CODE_OAUTH_TOKEN) throw Error('Claude credential reached evaluation build');
const child = spawnSync(participant ? process.execPath : ${JSON.stringify(engine)}, participant ? [${JSON.stringify(join(root,'tests/support/scripted-claude.mjs'))},...args] : args,{stdio:'inherit'});
if(child.status===0 && args[0]==='run' && args.includes('--detach') && args.includes('--network=none')) {
  const name=args[args.indexOf('--name')+1];
  const probe=spawnSync(${JSON.stringify(engine)},['exec',name,'node','-e',
    "const fs=require('node:fs');for(const path of process.argv.slice(1)) if(fs.existsSync(path)) throw Error(path);if(process.env.REHEARSAL_HOST_SECRET||process.env.CLAUDE_CODE_OAUTH_TOKEN)throw Error('credential in service');",
    '/client.mjs',...${JSON.stringify(canaries)}],{stdio:'inherit'});
  if(probe.status!==0) process.exit(1);
}
process.exit(child.status ?? 1);
`,{mode:0o700});
  const child = spawn(process.execPath,['src/bench.ts','--workflow',arm,'--workload','orders','--steps','3'],{cwd:root,
    env:{...process.env,REHEARSAL_ENGINE:engine,REHEARSAL_TRANSPORT:transport,REHEARSAL_ARM:arm,REHEARSAL_HOST_SECRET:'host-only',BENCHMARK_STORE:parent,
      PATH:transport+':'+process.env.PATH,CLAUDE_CODE_OAUTH_TOKEN:'local-fixture-token'},stdio:'inherit'});
  const code = await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)});
  assert.equal(code,0,arm);
}
const executions = await Promise.allSettled(arms.map(run));
const ids = (await readdir(join(store,'trajectories'),{withFileTypes:true})).filter(d=>d.isDirectory()&&!d.name.endsWith('.git')).map(d=>d.name);
const comparison = await compareTrajectories(store,ids);
await writeFile(join(parent,'comparison.json'),JSON.stringify(comparison,null,2));
for(const result of executions) if(result.status==='rejected') throw result.reason;
for(const arm of comparison.workflows) {
  const state = JSON.parse(await readFile(join(store,'trajectories',arm.trajectoryId,'trajectory.json')));
  const wire=(await readFile(join(parent,arm.workflow,'wire.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  if (arm.workflow === 'katatay') {
    const smoke = wire.filter(row => row.cacheSmoke).map(row => row.cacheSmoke);
    assert.deepEqual(smoke.map(run => run.pass),[1,2]);
    assert.equal(smoke[0].container,smoke[1].container);
    assert.equal(smoke[0].image,smoke[1].image);
    for (const run of smoke) {
      assert.equal(run.uid,process.getuid());
      assert.equal(run.report.numPassedTests,1);
      assert.equal(run.report.numTotalTests,1);
    }
  }
  let previous = state.seed;
  const sessions = new Set();
  assert.equal(arm.steps.length,3);
  for(const [i,step] of arm.steps.entries()) {
    assert.equal(step.attempts.length,1);
    const [a]=step.attempts;
    assert.equal(a.status,'completed',a.reason);
    assert.equal(a.startingSha,previous);
    previous=a.sha;
    const session=a.dispatches[0].session;
    assert(!sessions.has(session));
    sessions.add(session);
    const requests=a.interactions.filter(e=>e.kind==='clarification-request');
    assert.equal(requests.length,i===2?0:1);
    if(i===0) {
      const event=requests[0].content;
      assert.equal(event.selections[0].answer,'UUID');
      assert.equal(event.selections[0].rule,'recommendation');
      assert(wire.some(r=>r.session===session && r.received?.response?.request_id===event.requestId));
    }
    if(i===1) assert.deepEqual(requests[0].content.map(q=>q.rule),['recommendation','first-option','best-judgment']);
    const messages=wire.filter(r=>r.session===session && r.received?.type==='user').map(r=>r.received.message.content);
    assert.deepEqual(messages,a.dispatches.map(d=>d.prompt));
    const initial=state.schedule.releases[i].task + (arm.workflow==='prompt-guardrails'?'\n\n'+state.schedule.engineeringInstructions.text:'');
    assert.equal(messages[0],initial);
    assert.equal(messages.filter(p=>p===initial).length,1);
    assert.equal(a.costUsd,i===1?null:0);
    if(arm.workflow==='katatay') {
      assert.equal(messages.filter(p=>p===state.schedule.improvement).length,1);
      assert.equal(a.native.recorded.event,'recorded');
      assert(a.native.events.some(e=>e.event==='triaged'));
      assert(a.native.events.some(e=>e.event==='verified'));
      const remote=join(store,'trajectories',state.trajectoryId+'.git');
      assert.equal(execFileSync('git',['--git-dir',remote,'rev-parse',a.sha+'^{tree}'],{encoding:'utf8'}).trim(),a.native.indexTree);
      assert.equal(a.native.approvals.length,1);
      const grant=a.native.approvals[0];
      assert.equal(grant.sessionId,session);
      assert.equal(await readFile(grant.path,'utf8'),await readFile(grant.retainedSnapshot,'utf8'));
      assert(wire.some(r=>r.session===session && r.received?.response?.request_id===grant.requestId && r.received.response.response.behavior==='allow'));
    } else assert.equal(messages.length,i===1?2:1);
    const total=[2,4,5][i], missed=arm.workflow==='prompt-guardrails'&&i===1;
    assert.deepEqual(a.evaluation.active,{passed:total-Number(missed),total});
    const fresh = [1,2,1][i];
    assert.deepEqual(a.evaluation.newScenarios,{passed:fresh-Number(missed),total:fresh});
    assert.deepEqual(a.evaluation.scenarios.filter(s=>s.status!=='passed').map(s=>s.id),missed?['submit.atomic']:[]);
    assert.equal(a.participant.suite.status,'passed');
    assert.equal(a.participant.coverage.status,'measured');
    assert.equal(a.participant.mutation.status,'measured');
  }
}
console.log('Nine deliveries passed. Comparison:',join(parent,'comparison.json'));
