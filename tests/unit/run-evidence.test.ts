import { mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { launch, main, replay } from '../../src/bench.ts';
import * as evaluator from '../../src/evaluation/score.ts';
import type { Observation } from '../../src/evaluation/scenarios.ts';
import * as trajectory from '../../src/isolation/trajectory.ts';
import * as participant from '../../src/operator/session.ts';
import { checked, nodeImage, root } from '../../src/process.ts';
import { installDockerFixture, json, tempStore } from '../support/store.ts';

const args = ['--workflow', 'vanilla', '--workload', 'farewell'];
const baseline: Observation[] = [
  { id: 'greeting.named', version: 1, status: 'passed' },
  { id: 'greeting.empty', version: 1, status: 'passed' },
];
const submission: Observation[] = [
  ...baseline,
  { id: 'farewell.custom', version: 1, status: 'failed', actual: 'Goodbye, Ada!' },
];
let store: string;

beforeEach(async () => {
  store = await realpath(await tempStore());
  await installDockerFixture(store);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(store, { recursive: true, force: true });
});

async function reportFile() {
  const [id] = await readdir(join(store, 'runs'));
  return join(store, 'runs', id, 'result.json');
}

test('separates delivery through capture from the two evaluations and replay', async () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  let now = 500;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(evaluator, 'score').mockImplementation(async (_remote, _sha, seedOnly) => {
    now += seedOnly ? 20 : 35;
    return seedOnly ? baseline : submission;
  });
  const capture = trajectory.capture;
  vi.spyOn(trajectory, 'capture').mockImplementation(async (...args) => {
    now += 60;
    return capture(...args);
  });

  // A behavioural failure is a measured result of a completed run.
  expect(await main(args)).toBe(0);
  const file = await reportFile();
  expect(output).toHaveBeenCalledWith('Run evidence:', file);
  const originalBytes = await readFile(file, 'utf8');
  const report = JSON.parse(originalBytes);
  expect(report).toMatchObject({
    workflow: 'vanilla', workload: 'farewell', deliveryMs: 60, evaluatorMs: 55,
    completion: 'completed', recoveryWorkspace: null,
    pins: { nodeImage, claudeVersion: '2.1.316', model: 'claude-opus-4-6', vitest: '5.0.3' },
    benchmark: { sha: await checked('git', ['rev-parse', 'HEAD'], root), sourceDigest: expect.stringMatching(/^[0-9a-f]{64}$/) },
  });
  expect(report.remote).toBe(join(store, 'trajectories', report.trajectoryId + '.git'));
  expect(originalBytes.endsWith('\n')).toBe(true);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect((await stat(dirname(report.remote))).mode & 0o777).toBe(0o700);
  expect(await readdir(dirname(file))).toEqual(['result.json']);

  await replay(store, report.runId);
  await replay(store, report.runId);
  const replays = (await readdir(dirname(file))).filter(name => /^replay-.+\.json$/.test(name));
  expect(replays).toHaveLength(2);
  for (const name of replays) {
    expect(await json(join(dirname(file), name))).toMatchObject({
      runId: report.runId, submittedSha: report.snapshot.sha, benchmark: report.benchmark,
      evaluatorMs: 35, evaluation: report.evaluation,
    });
  }
  expect(await readFile(file, 'utf8')).toBe(originalBytes);
});

test('rejects a manifest filed under a different run ID before starting evaluation', async () => {
  const dir = join(store, 'runs', '151981cf-8559-480b-a483-8bdf4234bac9');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'result.json'), JSON.stringify({
    runId: '45bc2d8d-ca25-44c1-a0b8-5a40ca0b5243', snapshot: { sha: 'submitted' },
  }));
  const score = vi.spyOn(evaluator, 'score');
  await expect(replay(store, '151981cf-8559-480b-a483-8bdf4234bac9')).rejects.toThrow('no captured revision');
  expect(score).not.toHaveBeenCalled();
});

test('reports one failed seed greeting and stops before launching the participant', async () => {
  const mixed = [baseline[0], { ...baseline[1], status: 'failed' as const }];
  vi.spyOn(evaluator, 'score').mockResolvedValueOnce(mixed);
  const develop = vi.spyOn(participant, 'develop');
  expect(await main(args)).toBe(1);
  const report = await json(await reportFile());
  expect(report).toMatchObject({
    baseline: mixed, completion: 'not_started', evaluation: null,
    snapshot: { status: 'unavailable', sha: null }, errors: ['Error: Seed greeting evaluation failed'],
  });
  expect(develop).not.toHaveBeenCalled();
});

test('returns a failing exit status if a completed submission cannot be evaluated', async () => {
  vi.spyOn(evaluator, 'score').mockResolvedValueOnce(baseline).mockResolvedValueOnce([
    { id: 'farewell.custom', version: 1, status: 'unavailable', reason: 'evaluator offline' },
  ]);
  expect(await main(args)).toBe(1);
  expect(await json(await reportFile())).toMatchObject({
    completion: 'completed', errors: [], evaluation: { status: 'infrastructure_error' },
    snapshot: { status: 'captured' },
  });
});

test('removes scratch when seed initialization fails before there is a product to recover', async () => {
  vi.spyOn(trajectory, 'initializeTrajectory').mockRejectedValueOnce(new Error('seed unavailable'));
  const result = await launch(store);
  expect(result.errors).toEqual(['Error: seed unavailable']);
  expect(result.recoveryWorkspace).toBeNull();
  expect(await readdir(dirname(await reportFile()))).toEqual(['result.json']);
});

test('redacts a literal credential from an outer run error before returning and saving it', async () => {
  const token = 'fixture.token[1]';
  const message = `seed failed: ${token}, retry failed: ${token}`;
  vi.spyOn(trajectory, 'initializeTrajectory').mockRejectedValueOnce(new Error(message));

  const result = await launch(store, token);
  expect(result.errors).toEqual(['Error: seed failed: [redacted], retry failed: [redacted]']);
  const bytes = await readFile(await reportFile(), 'utf8');
  expect(bytes).not.toContain(token);
  expect(JSON.parse(bytes).errors).toEqual(result.errors);
});

test('preserves an outer diagnostic verbatim when the credential is absent', async () => {
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  const message = 'seed failed: undefined\n  retry details: [unavailable]';
  vi.spyOn(trajectory, 'initializeTrajectory').mockRejectedValueOnce(new Error(message));

  const result = await launch(store);
  expect(result.credentialAvailable).toBe(false);
  expect(result.errors).toEqual(['Error: ' + message]);
  expect((await json(await reportFile())).errors).toEqual(result.errors);
});

test('redacts every occurrence of the credential in both the checkpoint and final report', async () => {
  const token = 'local-fixture-token';
  vi.spyOn(participant, 'develop').mockRejectedValueOnce(new Error('first ' + token + ' second ' + token));
  let checkpoint = '';
  vi.spyOn(evaluator, 'score').mockResolvedValueOnce(baseline).mockImplementationOnce(async () => {
    checkpoint = await readFile(await reportFile(), 'utf8');
    return submission;
  });
  const result = await launch(store, token);
  expect(result.errors).toEqual(['Error: first [redacted] second [redacted]']);
  const final = await readFile(await reportFile(), 'utf8');
  for (const [stage, bytes] of [['pre-evaluation checkpoint', checkpoint], ['final report', final]]) {
    expect(bytes.includes(token), stage + ' persisted the synthetic credential').toBe(false);
    expect(JSON.parse(bytes).errors, stage).toEqual(result.errors);
  }
});


test('two launches in one store retain independently retrievable revisions and reports', async () => {
  vi.spyOn(evaluator, 'score').mockImplementation(async (_remote, _sha, seedOnly) => seedOnly ? baseline : submission);
  const first = await launch(store);
  const firstFile = join(store, 'runs', first.runId, 'result.json');
  const before = await readFile(firstFile);
  const second = await launch(store);

  expect(second.runId).not.toBe(first.runId);
  expect(second.remote).not.toBe(first.remote);
  expect(second.startingSha).toBe(first.startingSha);
  for (const run of [first, second]) {
    expect(run.snapshot.status).toBe('captured');
    expect(await checked('git', ['--git-dir', run.remote, 'rev-parse', 'refs/heads/main'])).toBe(run.snapshot.sha);
    expect(await json(join(store, 'runs', run.runId, 'result.json'))).toMatchObject({
      runId: run.runId, remote: run.remote, snapshot: run.snapshot, errors: [],
    });
  }
  expect(await readFile(firstFile)).toEqual(before);
});

test('finishes cleanup if the scratch directory has already been removed', async () => {
  vi.spyOn(trajectory, 'initializeTrajectory').mockImplementationOnce(async (_remote, scratch) => {
    await rm(scratch, { recursive: true });
    throw new Error('seed unavailable');
  });
  const result = await launch(store);
  expect(result.errors).toEqual(['Error: seed unavailable']);
  expect(await json(await reportFile())).toMatchObject({ runId: result.runId, recoveryWorkspace: null });
});
