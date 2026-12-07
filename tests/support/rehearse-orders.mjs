// Manually exercise the CLI with deterministic participants and real offline Docker scoring.
// Mirrors the three operator launch commands, inside a disposable, explicitly separate store.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, readdir, rm, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { root, workloadDir } from '../../src/process.ts';
import { evidenceRoot } from '../../src/bench.ts';
import { readReleases } from '../../src/evaluation/workload.ts';
import { compareTrajectories } from '../../src/comparison.ts';

const dir = await mkdtemp(join(await evidenceRoot(),'rehearsal-'));
const engine = execFileSync('which',['docker'],{encoding:'utf8'}).trim();
const releases = await readReleases(undefined,workloadDir('orders'));
const prompts = releases.map(r=>r.task);
async function run(workflow) {
  const bin = join(dir,'transport-'+workflow);
  await mkdir(bin);
  for (const [source,target] of [
    ['docker.cjs',workflow === 'katatay' ? 'vanilla-docker.cjs' : 'docker'],
    ['measurement.cjs','measurement.cjs'],['orders-participant.cjs','orders-participant.cjs'],['claude-turn.jsonl','turn'],
    ...(workflow === 'katatay' ? [['katatay-docker.cjs','docker']] : []),
  ]) await copyFile(join(root,'tests/fixtures',source),join(bin,target));
  await chmod(join(bin,'docker'),0o700);
  await writeFile(join(bin,'order-releases.json'),JSON.stringify(prompts));
  await writeFile(join(bin,'real-evaluator-engine'),engine);
  await copyFile(join(workloadDir('orders'),'calibration/reference.mjs'),join(bin,'reference.mjs'));
  if (workflow === 'prompt-guardrails') await writeFile(join(bin,'rehearsal-fault.json'),JSON.stringify({8:'accept-decline'}));
  const child = spawn(process.execPath,['src/bench.ts','--workflow',workflow,'--workload','orders','--steps',String(prompts.length)],{
    cwd:root,env:{...process.env,PATH:bin+':'+process.env.PATH,FAREWELL_STORE:dir,CLAUDE_CODE_OAUTH_TOKEN:'local-fixture-token'},
    stdio:['ignore','pipe','inherit'],
  });
  child.stdout.on('data',chunk=>process.stdout.write(workflow+' '+chunk));
  const code = await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve)});
  assert.equal(code,0,workflow+' exit code; evidence in '+dir);
  const sent = (await readFile(join(bin,'order-prompts.jsonl'),'utf8')).trim().split('\n').map(s=>JSON.parse(s).prompt);
  assert.deepEqual(sent,prompts);
}

console.log('Local rehearsal store:',dir);
const executions = await Promise.allSettled(['vanilla','prompt-guardrails','katatay'].map(run));
for (const result of executions) if (result.status === 'rejected') throw result.reason;
const ids = (await readdir(join(dir,'trajectories'),{withFileTypes:true})).filter(e=>e.isDirectory() && !e.name.endsWith('.git')).map(e=>e.name);
const comparison = await compareTrajectories(dir,ids);
for (const arm of comparison.workflows) {
  assert.equal(arm.steps.length,prompts.length);
  for (const [i,step] of arm.steps.entries()) {
    const [a] = step.attempts;
    assert.equal(step.attempts.length,1);
    assert.equal(a.status,'completed');
    const intentionallyRed = arm.workflow === 'prompt-guardrails' && i === 7;
    const total = releases[i].suite.cases.length;
    assert.deepEqual(a.evaluation.active,{total,passed:total-Number(intentionallyRed)});
    if (intentionallyRed) assert.deepEqual(a.evaluation.regressions.ids,['payment.decline']);
    if (releases[i].review) assert.equal(a.review.outcome,'pending');
  }
}
await rm(dir,{recursive:true,force:true});
console.log('Three local trajectories, all scheduled submissions and matched comparison passed.');
