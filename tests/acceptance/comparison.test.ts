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
  vi.stubEnv('BENCHMARK_STORE',dirname(store));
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
    const releases=(await readReleases(2)).map(r=>({...r,suite}));
    const loader = vi.spyOn(definitions,'readReleases').mockResolvedValue(releases);
    try {
      for (const workflow of arms) {
        const bin = await transport(workflow);
        expect(await main(['--workflow',workflow,'--workload','orders','--steps','2'])).toBe(0);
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
      expect(reports.map(r=>r.dispatches[0].prompt)).toEqual(state.schedule.releases.map(r=>r.task+(state.workflow==='prompt-guardrails'?'\n\n'+state.schedule.engineeringInstructions!.text:'')));
      expect(reports[0].startingSha).toBe(state.seed);
      expect(reports[1].startingSha).toBe(reports[0].snapshot.sha);
      for (const r of reports) expect(await checked('git',['--git-dir',r.remote,'rev-parse',r.ref])).toBe(r.snapshot.sha);
    }
  });

  test('A trajectory launched without a model selection requests claude-opus-5-5 on every participant turn. [AC0013.1]', () => {
    expect(states.map(s => s.schedule.model)).toEqual(arms.map(() => 'claude-opus-5-5'));
    for (const turns of commands) {
      expect(turns.length).toBeGreaterThanOrEqual(2);
      expect(turns.map(args=>args[args.indexOf('--model')+1])).toEqual(Array(turns.length).fill('claude-opus-5-5'));
    }
  });

  test('A trajectory launched with an explicit model requests that model on every participant turn across releases. [AC0013.3]', async () => {
    const selected = 'fixture-alternate-model';
    const known = new Set(ids());
    const explicitIds: string[] = [];
    const loader = vi.spyOn(definitions, 'readReleases').mockResolvedValue(states[0].schedule.releases);
    try {
      for (const workflow of arms) {
        const bin = await transport(workflow, workflow === 'katatay' ? 'recorded' : 'asks');
        expect(await main(['--workflow', workflow, '--workload', 'orders', '--steps', '2', '--model', selected])).toBe(0);
        const [id] = (await readdir(join(store, 'trajectories'))).filter(n => !n.endsWith('.git') && !known.has(n));
        known.add(id);
        explicitIds.push(id);
        const state: Trajectory = await json(join(store, 'trajectories', id, 'trajectory.json'));
        expect(state.schedule.model).toBe(selected);
        expect(state.schedule.experimentDigest).toBe(experimentDigest(state.schedule));
        expect(state.schedule.experimentDigest).not.toBe(states[0].schedule.experimentDigest);
        const calls: string[][] = (await logEntries(join(bin, workflow === 'katatay' ? 'channels' : 'calls')))
          .filter(args => args.includes('--model'));
        expect(state.steps).toHaveLength(2);
        for (const step of state.steps) {
          const report = await json(reportPath(store, step.attempts[0]));
          expect(report.pins.model).toBe(selected);
          const purposes = report.dispatches.map((d: {purpose: string}) => d.purpose);
          expect(purposes).toEqual(expect.arrayContaining(workflow === 'katatay'
            ? ['product', 'native-continuation', 'post-triage-improvement', 'record'] : ['product', 'clarification']));
          const turns = calls.filter(args => args.includes(report.session.id));
          expect(turns).toHaveLength(purposes.length);
          for (const [index, args] of turns.entries()) {
            expect(args[args.indexOf('--model') + 1]).toBe(selected);
            expect(args).toContain(index === 0 ? '--session-id' : '--resume');
          }
        }
      }
      expect((await compareTrajectories(store, explicitIds)).model).toBe(selected);
      await expect(main(['--compare', [ids()[0], ...explicitIds.slice(1)].join(',')])).rejects.toThrow('matching frozen inputs');
    } finally { loader.mockRestore(); }
  }, 120000);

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
      expect(second.attempts[0].startingSha).toBe(a.sha);
    }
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

  test('An attempt with missing reported cost is distinguishable from a measured zero-cost attempt. [AC0004.5]', async () => {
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

      const [implementation] = report.dispatches;
      const improvement=structuredClone(implementation);
      improvement.purpose='clarification';
      report.dispatches.push(improvement);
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


test('A participant turn reporting a different model cannot complete successfully. [AC0013.2]',async()=>{
  const fixture=await sequenceStore('vanilla','wrong-model');stores.push(fixture.store);
  expect(await main(['--workflow','vanilla','--workload','orders','--steps','1','--model','fixture-selected'])).toBe(1);
  const state=await manifest(fixture.store);
  const report=await json(reportPath(fixture.store,state.steps[0].attempts[0]));
  expect(report.completion).toBe('model_mismatch');
  expect(report.session.turns[0].models).toEqual(['other-model']);
  expect(report.pins.model).toBe('fixture-selected');
  expect(report.dispatches[0].result).toMatchObject({status:'model_mismatch', reportedCostUsd:0.125,
    usageStatus:'reported', usage:{input_tokens:15,output_tokens:11}});
},30000);
