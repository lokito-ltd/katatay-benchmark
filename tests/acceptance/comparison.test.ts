import { join, dirname } from 'node:path';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { main } from '../../src/bench.ts';
import { compareTrajectories } from '../../src/comparison.ts';
import { experimentDigest, type Trajectory } from '../../src/sequence.ts';
import { digest, readReleases } from '../../src/evaluation/workload.ts';
import * as definitions from '../../src/evaluation/workload.ts';
import { checked } from '../../src/process.ts';
import { sequenceStore, reportPath, manifest, logEntries } from '../support/sequence.ts';
import { json, tempStore } from '../support/store.ts';

const arms = ['vanilla','prompt-guardrails','katatay'] as const;
const stores: string[] = [];
let store: string;
const states: Trajectory[] = [];
const commands: string[][][] = [];
const ids = () => states.map(s=>s.trajectoryId);
async function transport(workflow: typeof arms[number], mode?: string) {
  const fixture = await sequenceStore(workflow,mode);
  stores.push(fixture.store);
  vi.stubEnv('FAREWELL_STORE',store);
  return fixture.bin;
}
beforeAll(async () => { store = await tempStore(); stores.push(store); });
afterAll(async () => {
  vi.restoreAllMocks(); vi.unstubAllEnvs();
  await Promise.all(stores.map(s=>rm(s,{recursive:true,force:true})));
});

describe('matched synthetic releases', () => {
  beforeAll(async () => {
    const [base] = await readReleases(1);
    const sample = base.suite.cases.find(c=>c.seed)!;
    const cases = [sample];
    const suite = {...base.suite,cases,digest:digest(JSON.stringify([cases,base.suite.files]))};
    const releases = [{id:'alpha',task:'Implement the first public change.',suite},
      {id:'beta',task:'Preserve the greeting while reorganising the implementation.',suite,review:'Inspect the shared greeting logic.'}];
    const loader = vi.spyOn(definitions,'readReleases').mockResolvedValue(releases);
    try {
      for (const workflow of arms) {
        const bin = await transport(workflow);
        expect(await main(['--workflow',workflow,'--workload','farewell','--steps','2'])).toBe(0);
        const [id] = (await readdir(join(store,'trajectories'))).filter(n=>!n.endsWith('.git') && !ids().includes(n));
        states.push(await json(join(store,'trajectories',id,'trajectory.json')));
        const log = await readFile(join(bin,workflow === 'katatay' ? 'channels' : 'calls'),'utf8');
        commands.push(log.trim().split('\n').map(line=>JSON.parse(line)).filter(args=>args.includes('--model')));
      }
    } finally { loader.mockRestore(); }
  },120000);

  test('All three workflows receive the same ordered public releases from the same product seed. [AC0012.1]', async () => {
    expect(new Set(states.map(s=>s.seed)).size).toBe(1);
    expect(new Set(states.map(s=>s.schedule.experimentDigest)).size).toBe(1);
    for (const state of states) {
      const reports = await Promise.all(state.steps.map(s=>json(reportPath(store,s.attempts[0]))));
      expect(reports.map(r=>r.dispatches[0].prompt)).toEqual(['Implement the first public change.','Preserve the greeting while reorganising the implementation.']);
      expect(reports[0].startingSha).toBe(state.seed);
      expect(reports[1].startingSha).toBe(reports[0].snapshot.sha);
      for (const r of reports) expect(await checked('git',['--git-dir',r.remote,'rev-parse',r.ref])).toBe(r.snapshot.sha);
    }
  });

  test('A new run requests claude-opus-5-5 on every participant turn. [AC0013.1]', () => {
    for (const turns of commands) {
      expect(turns.length).toBeGreaterThanOrEqual(4);
      expect(turns.map(args=>args[args.indexOf('--model')+1])).toEqual(Array(turns.length).fill('claude-opus-5-5'));
    }
  });

  test('The operator can compare per-step outcomes and delivery costs from the three saved trajectories. [AC0012.6]', async () => {
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN',undefined);
    const output = vi.spyOn(console,'log').mockImplementation(()=>{});
    let comparison;
    try {
      expect(await main(['--compare',ids().join(',')])).toBe(0);
      comparison = JSON.parse(output.mock.calls.at(-1)![0]);
    } finally { output.mockRestore(); }
    expect(comparison.model).toBe('claude-opus-5-5');
    expect(comparison.workflows.map((w:{workflow:string})=>w.workflow)).toEqual(arms);
    for (const arm of comparison.workflows) {
      const [first,second] = arm.steps;
      const [a] = first.attempts;
      expect(a).toMatchObject({status:'completed',costUsd:null,tokens:{output_tokens:expect.any(Number)},
        evaluation:{active:{passed:1,total:1},regressions:{ids:[]}},participant:{suite:{status:'passed'}}});
      expect(a.deliveryMs).toBeGreaterThan(0);
      const {review} = second.attempts[0];
      expect(review.outcome).toBe('pending');
      const remote = join(store,'trajectories',arm.trajectoryId + '.git');
      const expectedDiff = await checked('git',['--git-dir',remote,'diff',a.sha,second.attempts[0].sha,'--','src']);
      expect(expectedDiff).toContain('diff --git a/src/greeting.ts b/src/greeting.ts');
      expect(await readFile(review.diff,'utf8')).toBe(expectedDiff + '\n');
      await writeFile(review.reviewFile,JSON.stringify({sha:review.sha,outcome:'fulfilled'}));
    }
    const compared = await compareTrajectories(store,ids());
    expect(compared.workflows.every(w=>w.steps[1].attempts[0].review?.outcome === 'fulfilled')).toBe(true);
  });

  test('Trajectories with different frozen experiment inputs are refused as a matched comparison. [AC0012.7]', async () => {
    const original = states[1];
    const file = join(store,'trajectories',original.trajectoryId,'trajectory.json');
    const changed = structuredClone(original);
    changed.schedule.improvement += ' Additional instruction.';
    changed.schedule.experimentDigest = experimentDigest(changed.schedule);
    changed.scheduleDigest = digest(JSON.stringify(changed.schedule));
    await writeFile(file,JSON.stringify(changed));
    try { await expect(compareTrajectories(store,ids())).rejects.toThrow('matching frozen inputs'); }
    finally { await writeFile(file,JSON.stringify(original)); }
  });

  test('rejects broken manifests, cross-filed scorecards and reviews for another revision', async () => {
    const state = states[0];
    const manifest = join(store,'trajectories',state.trajectoryId,'trajectory.json');
    const result = reportPath(store,state.steps[1].attempts[0]);
    const review = join(dirname(result),'refactor-review.json');
    const bytes = await readFile(result);
    await expect(compareTrajectories(store,ids().slice(1))).rejects.toThrow('three trajectory IDs');
    await expect(compareTrajectories(store,['../other',...ids().slice(1)])).rejects.toThrow('Invalid trajectory ID');
    await expect(compareTrajectories(store,[ids()[0],ids()[0],ids()[2]])).rejects.toThrow('three workflows');
    try {
      await writeFile(manifest,JSON.stringify({...state,seed:'different'}));
      await expect(compareTrajectories(store,ids())).rejects.toThrow('Invalid frozen experiment');
      await writeFile(manifest,JSON.stringify(state));
      await writeFile(result,JSON.stringify({...JSON.parse(bytes.toString()),stepId:state.steps[0].id}));
      await expect(compareTrajectories(store,ids())).rejects.toThrow('Attempt does not match');
      await writeFile(result,bytes);
      await writeFile(review,JSON.stringify({sha:'old',outcome:'fulfilled'}));
      await expect(compareTrajectories(store,ids())).rejects.toThrow('Invalid refactor review');
    } finally {
      await writeFile(manifest,JSON.stringify(state));
      await writeFile(result,bytes);
      await rm(review,{force:true});
    }
  });

  test('preserves missing reports, partial dispatches and measured zero cost', async () => {
    const state = states[0];
    const path = reportPath(store,state.steps[0].attempts[0]);
    const originalReport = await readFile(path);
    const report = JSON.parse(originalReport.toString());
    const journal = join(dirname(path),'attempt.json');
    const original = await readFile(journal);
    await rm(path);
    try {
      await rm(journal);
      const first = async () => (await compareTrajectories(store,ids())).workflows[0].steps[0].attempts[0];
      expect(await first()).toEqual({runId:report.runId,status:'missing'});
      await writeFile(journal,JSON.stringify({...report,dispatches:[{result:null}],session:null}));
      expect(await first()).toMatchObject({costUsd:null,tokens:null,dispatches:[{usage:null,costUsd:null}]});
      for (const d of report.dispatches) d.result.reportedCostUsd = 0;
      await writeFile(journal,JSON.stringify(report));
      expect((await first()).costUsd).toBe(0);

      const [implementation, improvement] = report.dispatches;
      implementation.result.reportedCostUsd = 0.125;
      improvement.result.reportedCostUsd = 0.25;
      await writeFile(journal,JSON.stringify(report));
      expect(await first()).toMatchObject({costUsd:0.375,dispatches:[{costUsd:0.125},{costUsd:0.25}]});

      improvement.result.reportedCostUsd = null;
      await writeFile(journal,JSON.stringify(report));
      expect(await first()).toMatchObject({costUsd:null,dispatches:[{costUsd:0.125},{costUsd:null}]});
    } finally { await writeFile(journal,original); await writeFile(path,originalReport); }
  });
});

describe.each(['vanilla','katatay'] as const)('%s legacy resume', workflow => {
  test('An interrupted legacy farewell trajectory resumes development with its original Opus 4.6 pin. [AC0013.3]', async () => {
    const fixture = await sequenceStore(workflow);
    stores.push(fixture.store);
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN',undefined);
    await expect(main(['--workflow',workflow,'--workload','farewell','--steps','2'])).rejects.toThrow('Development needs');

    // Recreate the persisted pre-5.5 format: the ready attempt held the pin,
    // while the trajectory's original schedule had no model field.
    const saved = await manifest(fixture.store);
    const file = join(fixture.store,'trajectories',saved.trajectoryId,'trajectory.json');
    for (const key of ['experiment','experimentDigest','workload','model']) delete saved.schedule[key];
    saved.scheduleDigest = digest(JSON.stringify(saved.schedule));
    await writeFile(file,JSON.stringify(saved));
    const journal = join(fixture.store,'runs',saved.steps[0].attempts[0],'attempt.json');
    const ready = await json(journal);
    ready.pins.model = 'claude-opus-4-6';
    ready.scheduleDigest = saved.scheduleDigest;
    await writeFile(journal,JSON.stringify(ready));

    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN','local-fixture-token');
    expect(await main(['--resume',saved.trajectoryId])).toBe(0);
    const calls = await logEntries(join(fixture.bin,workflow === 'katatay' ? 'channels' : 'calls'));
    const turns = calls.filter((args: string[]) => args.includes('--model'));
    const reports = await Promise.all(saved.steps.map((step: {attempts: string[]}) =>
      json(reportPath(fixture.store,step.attempts[0]))));
    expect(reports[1].startingSha).toBe(reports[0].snapshot.sha);
    expect(reports.map(r=>r.pins.model)).toEqual(['claude-opus-4-6','claude-opus-4-6']);
    expect(turns.length).toBe(reports.reduce((count,r)=>count+r.dispatches.length,0));
    expect(turns.length).toBeGreaterThanOrEqual(4);
    for (const args of turns) expect(args[args.indexOf('--model')+1]).toBe('claude-opus-4-6');
  },60000);
});

test('A participant turn reporting a different model cannot complete successfully. [AC0013.2]', async () => {
  for (const workflow of ['vanilla','katatay'] as const) {
    await transport(workflow,'wrong-model');
    const {launch} = await import('../../src/bench.ts');
    const report = await launch(store,'local-fixture-token',workflow);
    expect(report.session?.turns[0]).toMatchObject({models:['other-model'],status:'model_mismatch'});
    expect(report.completion).toBe('model_mismatch');
  }
},30000);
