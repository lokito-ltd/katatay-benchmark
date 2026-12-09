import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { main } from '../../src/bench.ts';
import * as evaluator from '../../src/evaluation/score.ts';
import * as definitions from '../../src/evaluation/workload.ts';
import * as measurement from '../../src/evaluation/participant.ts';
import * as trajectory from '../../src/isolation/trajectory.ts';
import { checked } from '../../src/process.ts';
import * as evidence from '../../src/run-evidence.ts';
import { json } from '../support/store.ts';
import { manifest, reportPath, sequenceArgs, sequenceStore } from '../support/sequence.ts';

let store: string;
beforeEach(async () => {
  ({ store } = await sequenceStore('vanilla'));
  vi.spyOn(evaluator, 'score').mockImplementation(async (_remote, _sha, seedOnly, suite) =>
    suite!.cases.filter(s => !seedOnly || s.seed).map(s => ({ id: s.id, version: s.version, status: 'passed' })));
  vi.spyOn(measurement, 'measureParticipant').mockResolvedValue(undefined);
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await rm(store, { recursive: true, force: true }); });

test.each([
  ['--resume', '../invalid'],
  ['--resume', 'a', '--steps', '2'],
  ['--steps', '20', '--workflow', 'vanilla', '--workload', 'orders'],
])('rejects invalid sequence arguments before creating a trajectory (%s %s)', async (...args) => {
  await expect(main(args)).rejects.toThrow(/Invalid trajectory ID|Invalid step count|Use --workflow/);
  expect(await readdir(store)).not.toContain('trajectories');
});

test.each(['--resume', '--replay', '--compare'])('%s rejects a model override before opening saved evidence', async mode => {
  const before = await readdir(store);
  await expect(main([mode, 'unused', '--model', 'fixture'])).rejects.toThrow('Use --workflow');
  expect(await readdir(store)).toEqual(before);
});

test('a blank model is rejected before launch writes trajectory evidence', async () => {
  await expect(main([...sequenceArgs('vanilla'), '--model', '  '])).rejects.toThrow('nonblank Claude model ID');
  expect(await readdir(store)).not.toContain('trajectories');
});

test('recovery refuses a changed schedule, invalid attempt identities and an unexpected step count', async () => {
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  await expect(main(sequenceArgs('vanilla'))).rejects.toThrow('Development needs');
  const state = await manifest(store);
  const file = join(store, 'trajectories', state.trajectoryId, 'trajectory.json');
  const resume = ['--resume', state.trajectoryId];
  for (const invalid of [
    { ...state, trajectoryId: state.steps[0].id },
    { ...state, schedule: { ...state.schedule, improvement: 'different' } },
    { ...state, steps: state.steps.slice(0, 1) },
    { ...state, steps: [state.steps[0], state.steps[0]] },
    { ...state, steps: [{ id: '../wrong', attempts: ['invalid'] }, state.steps[1]] },
    { ...state, steps: [{ ...state.steps[0], attempts: [] }, state.steps[1]] },
  ]) {
    await writeFile(file, JSON.stringify(invalid));
    await expect(main(resume)).rejects.toThrow('Trajectory identity or schedule mismatch');
  }
  expect(await readdir(join(store, 'runs'))).toHaveLength(1);
  expect(evaluator.score).not.toHaveBeenCalled();
});

test('a different runner digest prevents recovery before dispatch or scoring', async () => {
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  await expect(main(sequenceArgs('vanilla'))).rejects.toThrow('Development needs');
  const state = await manifest(store);
  const provenance = await evidence.provenance();
  vi.spyOn(evidence, 'provenance').mockResolvedValue({...provenance, sourceDigest:'different-runner'});
  await expect(main(['--resume', state.trajectoryId])).rejects.toThrow('Resume requires the frozen benchmark runner and tool lock');
  expect(await manifest(store)).toEqual(state);
  expect(evaluator.score).not.toHaveBeenCalled();
});

test('an unavailable evaluator preserves its first observation and consumes no development retry', async () => {
  const scenarios = (await definitions.readReleases(1))[0].suite.cases;
  const score = vi.mocked(evaluator.score);
  score.mockResolvedValueOnce(scenarios.filter(s => s.seed).map(s => ({ id: s.id, version: 1, status: 'passed' })));
  score.mockResolvedValueOnce(scenarios.map(s => ({ id: s.id, version: s.version, status: 'unavailable', reason: 'evaluator offline' })));
  expect(await main(sequenceArgs('vanilla'))).toBe(1);
  const state = await manifest(store);
  const [first, second] = state.steps.map((s: { attempts: string[] }) => s.attempts[0]);
  const firstFile = reportPath(store, first);
  const firstReport = await json(firstFile);
  const evidenceFile = join(store, 'runs', first, 'evaluation-' + firstReport.evaluationId + '.json');
  const original = await readFile(evidenceFile);
  const secondReport = await readFile(reportPath(store, second));
  expect(firstReport.evaluation.status).toBe('infrastructure_error');
  expect(JSON.parse(secondReport.toString()).startingSha).toBe(firstReport.snapshot.sha);
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  const calls = await readFile(join(store, 'bin/calls'));
  expect(await main(['--resume', state.trajectoryId])).toBe(0);
  const recovered = await json(firstFile);
  expect(recovered.evaluationId).not.toBe(firstReport.evaluationId);
  expect(recovered.evaluation.status).toBe('scored');
  expect(recovered.snapshot).toEqual(firstReport.snapshot);
  expect(await readFile(evidenceFile)).toEqual(original);
  expect(await readFile(reportPath(store, second))).toEqual(secondReport);
  expect(await readFile(join(store, 'bin/calls'))).toEqual(calls);
  expect(await readdir(join(store, 'runs'))).toHaveLength(2);
}, 30000);

test('a scorecard filed for another attempt is refused before new scoring', async () => {
  expect(await main(sequenceArgs('vanilla'))).toBe(0);
  const state = await manifest(store);
  const file = reportPath(store, state.steps[0].attempts[0]);
  const own = await json(file);
  const wrong = await json(reportPath(store, state.steps[1].attempts[0]));
  await writeFile(file, JSON.stringify(wrong));
  const count = vi.mocked(evaluator.score).mock.calls.length;
  await expect(main(['--resume', state.trajectoryId])).rejects.toThrow('Scorecard identity differs');
  await writeFile(file, JSON.stringify({ ...own, release: wrong.release }));
  await expect(main(['--resume', state.trajectoryId])).rejects.toThrow('Scorecard identity differs');
  expect(vi.mocked(evaluator.score).mock.calls.length).toBe(count);
}, 30000);

test('an exhausted infrastructure retry without a captured checkout blocks the next release', async () => {
  vi.spyOn(trajectory, 'checkout').mockRejectedValue(new Error('injected checkout failure'));
  await expect(main(sequenceArgs('vanilla'))).rejects.toThrow('no captured revision');
  const state = await manifest(store);
  expect(state.steps[0].attempts).toHaveLength(2);
  const runs = await readdir(join(store, 'runs'));
  expect(runs.sort()).toEqual([...state.steps[0].attempts].sort());
  for (const id of runs) {
    expect(await json(reportPath(store, id))).toMatchObject({ runId: id, completion: 'infrastructure_error',
      terminationReason: 'Error: injected checkout failure', stage: 'uncaptured', snapshot: { sha: null } });
  }
  const remote = join(store, 'trajectories', state.trajectoryId + '.git');
  expect(await checked('git', ['--git-dir', remote, 'for-each-ref', '--format=%(refname)'])).toBe('refs/heads/main');
}, 30000);

test.each(['empty', 'failed'] as const)('a measured %s baseline is reused without another evaluator invocation', async mode => {
  const score = vi.mocked(evaluator.score);
  score.mockResolvedValueOnce([]);
  const observed = mode === 'empty' ? [] : [{ id: 'draft.retrieve', version: 1, status: 'failed' as const }];
  score.mockResolvedValueOnce(observed);
  expect(await main(sequenceArgs('vanilla'))).toBe(0);
  const state = await manifest(store);
  const second = await json(reportPath(store, state.steps[1].attempts[0]));
  expect(second.baseline).toEqual(observed);
  expect(score.mock.calls.map(call => call[2])).toEqual([true, false, false]);
}, 30000);

test('a missing measurement at step three rescores the second release at its submitted revision', async () => {
  const [first, second] = await definitions.readReleases(2);
  const third = { ...second, id: 'third', task: second.task + ' Preserve the current behaviour.' };
  vi.spyOn(definitions, 'readReleases').mockResolvedValue([first, second, third]);
  const score = vi.mocked(evaluator.score);
  score.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([
    { id: 'submit.atomic', version: 2, status: 'unavailable' },
  ]);
  expect(await main(['--workflow', 'vanilla', '--workload', 'orders', '--steps', '3'])).toBe(1);
  const state = await manifest(store);
  const report = await json(reportPath(store, state.steps[2].attempts[0]));
  const predecessor = await json(reportPath(store, state.steps[1].attempts[0]));
  expect(score.mock.calls[3]).toEqual([report.remote, predecessor.snapshot.sha, false, second.suite]);
  expect(report.baseline.map((s: {id: string}) => s.id)).toEqual(second.suite.cases.map(s => s.id));
}, 30000);
