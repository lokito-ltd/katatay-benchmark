import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { main } from '../../src/bench.ts';
import * as evaluator from '../../src/evaluation/score.ts';

import * as measurements from '../../src/evaluation/participant.ts';
import * as evidence from '../../src/run-evidence.ts';
import * as host from '../../src/process.ts';
import { json } from '../support/store.ts';
import { logEntries, manifest, reportPath, sequenceArgs, sequenceStore } from '../support/sequence.ts';

let store: string;
let bin: string;
beforeEach(() => {
  // Recovery tests exercise the real CLI, Git and participant transport. A fixed
  // scorer isolates retry decisions from the separately tested evaluator.
  vi.spyOn(evaluator, 'score').mockImplementation(async (_remote, _sha, seedOnly, suite) =>
    suite!.cases.filter(s => !seedOnly || s.seed).map(s => ({ id: s.id, version: s.version, status: 'passed' })));
  vi.spyOn(measurements, 'measureParticipant').mockResolvedValue(undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (store) await rm(store, { recursive: true, force: true });
});

async function setup(workflow: evidence.Workflow = 'vanilla', mode?: string) {
  ({ store, bin } = await sequenceStore(workflow, mode));
}

// Fail the first checkpoint *after* the second push. The next process can
// recover only from the pre-push journal and the independently published ref.
async function interruptAfterPush() {
  await setup();
  const save = evidence.save;
  const checkpoint = vi.spyOn(evidence, 'save').mockImplementation(async (file, value) => {
    const a = value as { stage?: string; step?: number };
    if (a.stage === 'published' && a.step === 2) throw new Error('interrupted after push');
    await save(file, value);
  });
  await expect(main(sequenceArgs('vanilla'))).rejects.toThrow('interrupted after push');
  checkpoint.mockRestore();
  const state = await manifest(store);
  const first = state.steps[0].attempts[0];
  const second = state.steps[1].attempts[0];
  const journal = await json(join(store, 'runs', second, 'attempt.json'));
  expect(journal.stage).toBe('publishing');
  expect(journal.snapshot.sha).toBeNull();
  expect(await host.checked('git', ['--git-dir', journal.remote, 'rev-parse', journal.ref])).toBe(journal.intended.sha);
  return { state, first, second, journal, resume: ['--resume', state.trajectoryId] };
}

test('Recovery after publication scores the already published revision without starting another development session for that step. [AC0010.1]', async () => {
  const { resume, first, second, journal } = await interruptAfterPush();
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  const original = await readFile(reportPath(store, first));
  const calls = await readFile(join(bin, 'calls'));
  expect(await main(resume)).toBe(0);
  const recovered = await json(reportPath(store, second));
  expect(recovered.snapshot).toEqual(journal.intended);
  expect(recovered.session).toEqual(journal.session);
  expect(recovered.deliveryMs).toBe(journal.deliveryMs);
  expect(recovered.evaluation.active).toEqual({ passed: 4, total: 4 });
  expect(evaluator.score).toHaveBeenLastCalledWith(journal.remote, journal.intended.sha, false, journal.release.suite);
  expect(await readFile(reportPath(store, first))).toEqual(original);
  expect(await readFile(join(bin, 'calls'))).toEqual(calls);
}, 30000);

test('Repeated or concurrent recovery preserves completed results and sends at most one improvement request per attempt. [AC0010.2]', async () => {
  const { resume, first, second, state } = await interruptAfterPush();
  let entered!: () => void;
  let release!: () => void;
  const measuring = new Promise<void>(resolve => { entered = resolve; });
  const released = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(measurements.measureParticipant).mockImplementationOnce(async () => { entered(); await released; });
  const owner = main(resume);
  try {
    await measuring;
    await expect(main(resume)).rejects.toThrow(/locked|busy/i);
  } finally { release(); }
  expect(await owner).toBe(0);
  const files = [reportPath(store, first), reportPath(store, second)];
  const before = await Promise.all(files.map(file => readFile(file)));
  const count = vi.mocked(evaluator.score).mock.calls.length;
  expect(await main(resume)).toBe(0);
  expect(vi.mocked(evaluator.score).mock.calls.length).toBe(count);
  expect(await Promise.all(files.map(file => readFile(file)))).toEqual(before);
  const messages = (await readFile(join(bin,'messages'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  expect(messages.map(m=>m.prompt)).toEqual(state.schedule.releases.map((r:{task:string})=>r.task));
}, 30000);

async function failDeliveries(remaining: number) {
  await writeFile(join(bin,'infra-remaining'),String(remaining));
}

test('Resuming a trajectory requests its saved model for outstanding participant turns. [AC0013.4]', async () => {
  await setup('prompt-guardrails', 'asks');
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  const selected = 'fixture-recovery-model';
  await expect(main([...sequenceArgs('prompt-guardrails'), '--model', selected])).rejects.toThrow('Development needs');
  const state = await manifest(store);
  expect(state.schedule.model).toBe(selected);
  await expect(readFile(join(bin, 'messages'))).rejects.toMatchObject({code:'ENOENT'});
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'local-fixture-token');
  expect(await main(['--resume', state.trajectoryId])).toBe(0);
  const calls: string[][] = (await logEntries(join(bin, 'calls'))).filter(args => args.includes('--model'));
  for (const step of state.steps) {
    const report = await json(reportPath(store, step.attempts[0]));
    const turns = calls.filter(args => args.includes(report.session.id));
    expect(turns).toHaveLength(2);
    expect(turns[0]).toContain('--session-id');
    expect(turns[1]).toContain('--resume');
    expect(turns.map(args => args[args.indexOf('--model') + 1])).toEqual([selected, selected]);
  }
}, 30000);

test('A replacement attempt requests the model selected at trajectory launch. [AC0013.5]', async () => {
  await setup();
  await failDeliveries(1);
  const selected = 'fixture-retry-model';
  expect(await main(['--workflow', 'vanilla', '--workload', 'orders', '--steps', '1', '--model', selected])).toBe(0);
  const state = await manifest(store);
  const attempts = state.steps[0].attempts;
  expect(attempts).toHaveLength(2);
  const calls: string[][] = (await logEntries(join(bin, 'calls'))).filter(args => args.includes('--model'));
  expect(calls).toHaveLength(2);
  for (const [index, id] of attempts.entries()) {
    const report = await json(reportPath(store, id));
    expect(report.completion).toBe(index === 0 ? 'infrastructure_error' : 'completed');
    expect(report.pins.model).toBe(selected);
    expect(calls[index]).toContain(report.session.id);
    expect(calls[index][calls[index].indexOf('--model') + 1]).toBe(selected);
  }
}, 30000);

test('A confirmed development infrastructure failure before publication permits one automatic replacement from the same starting revision. [AC0010.3]', async () => {
  await setup();
  await failDeliveries(1);
  expect(await main(sequenceArgs('vanilla'))).toBe(0);
  const state = await manifest(store);
  const [first, replacement] = await Promise.all(state.steps[0].attempts.map((id: string) => json(reportPath(store, id))));
  expect(state.steps[0].attempts).toHaveLength(2);
  expect(first.completion).toBe('infrastructure_error');
  expect(first.ref).toBe('refs/heads/diagnostic/' + first.runId);
  expect(replacement).toMatchObject({ startingSha: first.startingSha, stepId: first.stepId, attempt: 2, completion: 'completed' });
  expect(replacement.session.id).not.toBe(first.session.id);
  expect(replacement.ref).not.toBe(first.ref);
  expect(await host.checked('git', ['--git-dir', first.remote, 'rev-parse', first.ref])).toBe(first.snapshot.sha);
  const second = await json(reportPath(store, state.steps[1].attempts[0]));
  expect(second.startingSha).toBe(replacement.snapshot.sha);
}, 30000);

test('An exhausted infrastructure retry retains both attempt identities, termination reasons and available delivery costs. [AC0010.4]', async () => {
  await setup();
  await failDeliveries(2);
  expect(await main(sequenceArgs('vanilla'))).toBe(1);
  const state = await manifest(store);
  const attempts = state.steps[0].attempts;
  expect(new Set(attempts).size).toBe(2);
  expect(attempts).toHaveLength(2);
  const reports = await Promise.all(attempts.map((id: string) => json(reportPath(store, id))));
  for (const [i, report] of reports.entries()) {
    expect(report).toMatchObject({ runId: attempts[i], attempt: i + 1, completion: 'infrastructure_error',
      terminationReason: 'Participant returned infrastructure_error', session: { tokens: { input_tokens: 15, output_tokens: 11 } } });
    expect(report.deliveryMs).toBeGreaterThan(0);
    expect(report.dispatches[0].result.reportedCostUsd).toBe(0.125);
    expect(report.dispatches[0].result.exitCode).toBe(125);
    expect(await host.checked('git', ['--git-dir', report.remote, 'rev-parse', report.ref])).toBe(report.snapshot.sha);
  }
  expect((await json(reportPath(store, state.steps[1].attempts[0]))).startingSha).toBe(reports[1].snapshot.sha);
  expect(await main(['--resume', state.trajectoryId])).toBe(1);
  expect(await readdir(join(store, 'runs'))).toHaveLength(3);
}, 30000);

test('A participant failure or native gate refusal retains its outcome without triggering an infrastructure retry. [AC0010.5]', async () => {
  await setup('katatay', 'failed-gate');
  expect(await main(sequenceArgs('katatay'))).toBe(1);
  const state = await manifest(store);
  for (const step of state.steps) {
    expect(step.attempts).toHaveLength(1);
    const report = await json(reportPath(store, step.attempts[0]));
    expect(report.completion).toBe('incomplete');
    expect(report.terminationReason).toContain('Native workflow stopped');
    expect(report.katatay.events.map((e: { event: string }) => e.event)).toContain('verify_failed');
    expect(report.katatay.recorded).toBeNull();
    expect(report.ref).toBe('refs/heads/diagnostic/' + report.runId);
  }
}, 60000);

test('A publication that does not match the saved trajectory and attempt is refused during recovery. [AC0010.6]', async () => {
  const { journal, resume, second } = await interruptAfterPush();
  const scoreCalls = vi.mocked(evaluator.score).mock.calls.length;
  const file = join(store, 'runs', second, 'attempt.json');
  await writeFile(file, JSON.stringify({ ...journal, trajectoryId: second }));
  await expect(main(resume)).rejects.toThrow('Attempt identity mismatch: trajectoryId');
  await writeFile(file, JSON.stringify(journal));
  await host.checked('git', ['--git-dir', journal.remote, 'update-ref', journal.ref, journal.startingSha, journal.intended.sha]);
  await expect(main(resume)).rejects.toThrow('Attempt publication conflicts');
  expect(vi.mocked(evaluator.score).mock.calls.length).toBe(scoreCalls);
  await expect(readFile(reportPath(store, second))).rejects.toMatchObject({ code: 'ENOENT' });
}, 30000);

test('recovery from the recorded post-triage dispatch intent keeps the partial revision and sends no second improvement',async()=>{
  await setup('katatay');
  const save=evidence.save;
  const improvement='Review and improve the project’s tests for this change. Run the relevant tests.';
  let interrupted=false;
  const powerLoss=vi.spyOn(evidence,'save').mockImplementation(async(path,value)=>{
    if(interrupted) throw new Error('fixture power loss');
    await save(path,value);
    const attempt=value as {stage?:string;interactions?:{kind:string}[];dispatches?:{purpose:string;result:unknown}[]};
    const last=attempt.dispatches?.at(-1);
    if(attempt.stage==='developing' && last?.purpose==='post-triage-improvement' && !last.result &&
       attempt.interactions?.at(-1)?.kind==='dispatch-written') {
      await vi.waitFor(async()=>expect((await readFile(join(bin,'messages'),'utf8'))).toContain(improvement));
      interrupted=true;
      throw new Error('fixture power loss');
    }
  });
  await expect(main([...sequenceArgs('katatay').slice(0,-1),'1'])).rejects.toThrow('fixture power loss');
  powerLoss.mockRestore();
  const state=await manifest(store);
  const first=state.steps[0].attempts[0];
  const file=join(store,'runs',first,'attempt.json');
  const journal=await json(file);
  const session=journal.dispatches.at(-1).session;
  expect(journal).toMatchObject({stage:'developing'});
  for(let n=0;n<2;n++) await main(['--resume',state.trajectoryId]);
  const actual=(await readFile(join(bin,'messages'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  expect(actual.filter(m=>m.session===session && m.prompt===improvement)).toHaveLength(1);
  const partial=await json(file);
  expect(partial.dispatches.at(-1)).toMatchObject({purpose:'post-triage-improvement',result:null});
  expect(partial).toMatchObject({completion:'infrastructure_error',stage:'published'});
  expect(await host.checked('git',['--git-dir',partial.remote,'show',partial.ref+':src/shop.ts'])).toContain('createServer');
},60000);
