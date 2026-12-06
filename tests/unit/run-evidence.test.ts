import { mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { launch, main, replay } from '../../src/bench.ts';
import * as measurements from '../../src/evaluation/participant.ts';
import * as evaluator from '../../src/evaluation/score.ts';
import type { Observation } from '../../src/evaluation/scenarios.ts';
import * as trajectory from '../../src/isolation/trajectory.ts';
import * as participant from '../../src/operator/session.ts';
import * as host from '../../src/process.ts';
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
  const measure = measurements.measureParticipant;
  vi.spyOn(measurements, 'measureParticipant').mockImplementation(async (...args) => {
    now += 45;
    await measure(...args);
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
    workflow: 'vanilla', workload: 'farewell', deliveryMs: 60, evaluatorMs: 100,
    completion: 'completed', recoveryWorkspace: null,
    pins: { nodeImage, claudeVersion: '2.1.316', model: 'claude-opus-4-6', vitest: '5.0.3' },
    benchmark: { sha: await checked('git', ['rev-parse', 'HEAD'], root), sourceDigest: expect.stringMatching(/^[0-9a-f]{64}$/) },
  });
  expect(report.remote).toBe(join(store, 'trajectories', report.trajectoryId + '.git'));
  expect(originalBytes.endsWith('\n')).toBe(true);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect((await stat(dirname(report.remote))).mode & 0o777).toBe(0o700);
  expect((await readdir(dirname(file))).sort()).toEqual(['result.json', 'result.json.evidence']);

  await replay(store, report.runId);
  await replay(store, report.runId);
  const replays = (await readdir(dirname(file))).filter(name => /^replay-.+\.json$/.test(name));
  expect(replays).toHaveLength(2);
  for (const name of replays) {
    expect(await json(join(dirname(file), name))).toMatchObject({
      runId: report.runId, submittedSha: report.snapshot.sha, benchmark: report.benchmark,
      evaluatorMs: 80, evaluation: report.evaluation,
    });
  }
  expect(await readFile(file, 'utf8')).toBe(originalBytes);
}, 30000);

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

test('replay exits unsuccessfully when the private evaluator alone is unavailable', async () => {
  const score = vi.spyOn(evaluator, 'score').mockImplementation(async (_remote, _sha, seedOnly) => seedOnly ? baseline : submission);
  const run = await launch(store);
  const unavailable: Observation[] = [{ id: 'farewell.named', version: 1, status: 'unavailable', reason: 'evaluator offline' }];
  score.mockResolvedValueOnce(unavailable);
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  expect(await main(['--replay', run.runId])).toBe(1);
  const dir = join(store, 'runs', run.runId);
  const [name] = (await readdir(dir)).filter(name => /^replay-.+\.json$/.test(name));
  expect(await json(join(dir, name))).toMatchObject({
    evaluation: { status: 'infrastructure_error', scenarios: unavailable },
    participant: { suite: { status: 'passed' }, coverage: { status: 'measured' }, mutation: { status: 'measured' }, infrastructureErrors: [] },
  });
}, 30000);

test('launch prints both sanitized diagnostics and bounds the container error while retaining raw stderr', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(evaluator, 'score').mockImplementation(async (_remote, _sha, seedOnly) => seedOnly ? baseline : submission);
  vi.spyOn(participant, 'develop').mockRejectedValueOnce(new Error('development: local-fixture-token'));
  const tail = 'diagnostic'.repeat(200);
  const stderr = 'discarded prefix' + tail + '  ';
  await writeFile(join(store, 'bin', 'suite-response.json'), JSON.stringify({ code: 125, stdout: '', stderr }));
  expect(await main(args)).toBe(1);
  const report = await json(await reportFile());
  const developmentError = 'Error: development: [redacted]';
  const containerError = 'Error: suite container exited 125: ' + tail;
  expect(report.errors).toEqual([developmentError]);
  expect(report.participant.infrastructureErrors).toEqual([containerError]);
  expect(log).toHaveBeenLastCalledWith('infrastructure_error', report.snapshot, report.evaluation.active, [developmentError, containerError]);
  expect((await json(report.participant.raw.suite)).stderr).toBe(stderr + '\n');
}, 20000);

test('a failed participant test with missing V8 evidence is retained on an unsuccessful CLI launch', async () => {
  vi.spyOn(evaluator, 'score').mockResolvedValue(baseline);
  const suite = {
    numTotalTests: 1, numPassedTests: 0, numFailedTests: 1, numPendingTests: 0, numTodoTests: 0, numFailedTestSuites: 1,
    testResults: [{ name: '/tmp/product/src/greeting.test.ts', message: '',
      assertionResults: [{ status: 'failed', fullName: 'greets a visitor' }] }],
  };
  await writeFile(join(store, 'bin', 'suite-response.json'), JSON.stringify({
    code: 0, stderr: '', stdout: JSON.stringify({ exitCode: 1, suite, coverage: null }),
  }));
  expect(await main(args)).toBe(1);
  const report = await json(await reportFile());
  expect(report.evaluation).toMatchObject({ status: 'scored', active: { passed: 2, total: 2 } });
  const reason = 'Error: V8 produced no coverage report';
  expect(report.participant).toMatchObject({
    suite: { status: 'failed', passed: 0, failed: 1, skipped: 0, failingNames: ['src/greeting.test.ts::greets a visitor'] },
    coverage: { status: 'unavailable', reason },
    mutation: { status: 'unavailable', reason: 'Participant suite failed' },
    infrastructureErrors: [reason],
  });
}, 20000);

test('a measurement container failure after a complete session yields a failing launch exit and a usable report', async () => {
  vi.spyOn(evaluator, 'score').mockImplementation(async (_remote, _sha, seedOnly) => seedOnly ? baseline : submission);
  await writeFile(join(store, 'bin', 'suite-response.json'), JSON.stringify({ code: 125, stdout: '', stderr: 'offline' }));
  expect(await main(args)).toBe(1);
  expect(await json(await reportFile())).toMatchObject({
    completion: 'completed', snapshot: { status: 'captured' }, evaluation: { status: 'scored', scenarios: submission },
    errors: [], participant: { infrastructureErrors: ['Error: suite container exited 125: offline'] },
  });
}, 20000);

test('removes scratch when seed initialization fails before there is a product to recover', async () => {
  vi.spyOn(trajectory, 'initializeTrajectory').mockRejectedValueOnce(new Error('seed unavailable'));
  const result = await launch(store);
  expect(result.errors).toEqual(['Error: seed unavailable']);
  expect(result.recoveryWorkspace).toBeNull();
  expect(await readdir(dirname(await reportFile()))).toEqual(['result.json']);
});

async function useInstructionFixture(kind: 'missing' | 'blank') {
  const fixture = join(store, 'runner');
  const relativePath = 'workloads/farewell/guardrails/engineering-instructions-v1.md';
  const path = join(fixture, relativePath);
  await mkdir(dirname(path), { recursive: true });
  await checked('git', ['init', '-q'], fixture);
  await writeFile(path, 'original instructions');
  await checked('git', ['add', relativePath], fixture);
  await checked('git', ['-c', 'user.name=Fixture', '-c', 'user.email=test@localhost', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'versioned instructions'], fixture);
  if (kind === 'missing') await rm(path);
  else await writeFile(path, '  \n');
  vi.spyOn(host, 'root', 'get').mockReturnValue(fixture);
  vi.spyOn(evaluator, 'score').mockResolvedValue(baseline);
  vi.spyOn(measurements, 'measureParticipant').mockResolvedValue(undefined);
}

test('a programmatic launch defaults to vanilla and completes without the guardrails instruction file', async () => {
  await useInstructionFixture('missing');
  const result = await launch(store);
  const vanilla = { workflow: 'vanilla', engineeringInstructions: null, completion: 'completed', errors: [] };
  expect(result).toMatchObject(vanilla);
  expect(await json(await reportFile())).toMatchObject(vanilla);
  expect(result.session?.turns).toHaveLength(2);
});

test.each(['missing', 'blank'] as const)('records an infrastructure error before starting Opus when guardrails instructions are %s', async kind => {
  await useInstructionFixture(kind);
  const result = await launch(store, undefined, 'prompt-guardrails');
  expect(result.completion).toBe('infrastructure_error');
  expect(result.session).toBeNull();
  expect(result.errors).toHaveLength(1);
  expect(result.errors[0]).toContain(kind === 'missing' ? 'ENOENT' : 'Empty engineering instructions');
  expect(await json(await reportFile())).toMatchObject({
    workflow: 'prompt-guardrails', engineeringInstructions: null, completion: 'infrastructure_error', errors: result.errors,
  });
  expect(await readFile(join(store, 'bin/calls'), 'utf8')).not.toContain('"--detach"');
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
}, 30000);

test('finishes cleanup if the scratch directory has already been removed', async () => {
  vi.spyOn(trajectory, 'initializeTrajectory').mockImplementationOnce(async (_remote, scratch) => {
    await rm(scratch, { recursive: true });
    throw new Error('seed unavailable');
  });
  const result = await launch(store);
  expect(result.errors).toEqual(['Error: seed unavailable']);
  expect(await json(await reportFile())).toMatchObject({ runId: result.runId, recoveryWorkspace: null });
});


test('replay preserves the original toolchain provenance and refuses a missing starting revision', async () => {
  vi.spyOn(evaluator, 'score').mockImplementation(async (_remote, _sha, seedOnly) => seedOnly ? baseline : submission);
  const run = await launch(store);
  const file = await reportFile();
  const older = await json(file);
  delete older.engineeringInstructions;
  delete older.participant;
  older.pins = { ...older.pins, vitest: 'previous Vitest version' };
  older.benchmark = { sha: 'original-benchmark', sourceDigest: 'original-digest' };
  const bytes = JSON.stringify(older);
  await writeFile(file, bytes);
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  expect(await main(['--replay', run.runId])).toBe(0);
  const [name] = (await readdir(dirname(file))).filter(name => /^replay-.+\.json$/.test(name));
  const saved = await json(join(dirname(file), name));
  expect(saved.evaluation).toEqual(older.evaluation);
  expect(saved).not.toHaveProperty('engineeringInstructions');
  expect(saved.startingSha).toBe(run.startingSha);
  expect(saved.submittedSha).toBe(older.snapshot.sha);
  expect(saved.developmentBenchmark).toEqual(older.benchmark);
  expect(saved.pins).toEqual(older.pins);
  expect(saved.measurementPins).toEqual({ nodeImage, vitest: '5.0.3', coverageV8: '5.0.3', stryker: '10.0.0' });
  expect(saved.benchmark.sha).toBe(await checked('git', ['rev-parse', 'HEAD'], root));
  expect(saved.participant.suite.status).toBe('passed');
  expect(saved.participant.coverage).toEqual(run.participant.coverage);
  expect(saved.participant.mutation).toEqual(run.participant.mutation);
  expect(await readFile(file, 'utf8')).toBe(bytes);
  delete older.startingSha;
  await writeFile(file, JSON.stringify(older));
  await expect(main(['--replay', run.runId])).rejects.toThrow('no frozen release or starting revision');
}, 20000);
