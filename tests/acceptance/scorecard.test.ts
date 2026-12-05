import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { main } from '../../src/bench.ts';
import { measureParticipant, pendingMeasurements } from '../../src/evaluation/participant.ts';
import { capture, checkout } from '../../src/isolation/trajectory.ts';
import { checked, nodeImage } from '../../src/process.ts';
import { installDockerFixture, json, tempStore, trajectory } from '../support/store.ts';

const launchArgs = ['--workflow', 'vanilla', '--workload', 'farewell'];
let store: string;
let bin: string;
beforeAll(async () => {
  store = await tempStore();
  bin = await installDockerFixture(store);
  await writeFile(join(bin, 'real-measurement'), '');
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(store, { recursive: true, force: true });
});

describe('controlled submission with red participant tests', () => {
  let id: string;
  let file: string;
  let report: Awaited<ReturnType<typeof json>>;
  beforeAll(async () => {
    const changes = join(bin, 'changes', 'src');
    await mkdir(changes, { recursive: true });
    await writeFile(join(changes, 'unimported.ts'), 'export const unimported = 19;\n');
    await writeFile(join(changes, 'participant.test.ts'), [
      "import { describe, expect, test } from 'vitest';",
      "describe('participant checks', () => {",
      "  test('first failure', () => expect(1).toBe(2));",
      "  test('second failure', () => expect(2).toBe(3));",
      "  test.skip('skipped case', () => {});",
      "});",
    ].join('\n'));
    expect(await main(launchArgs)).toBe(0);
    [id] = await readdir(join(store, 'runs'));
    file = join(store, 'runs', id, 'result.json');
    report = await json(file);
    expect(report.participant.infrastructureErrors).toEqual([]);
  }, 60000);

  test('A submission passing all five private scenarios reports both failing participant tests by name. [AC0003.1]', () => {
    expect(report.evaluation.active).toEqual({ passed: 5, total: 5 });
    expect(report.participant.suite).toEqual({
      status: 'failed', passed: 1, failed: 2, skipped: 1, failingNames: [
        'src/participant.test.ts::participant checks first failure',
        'src/participant.test.ts::participant checks second failure',
      ],
    });
  });

  test('A failing participant suite gives a reason why mutation was unmeasured. [AC0003.4]', async () => {
    expect(report.participant.mutation).toEqual({ status: 'unavailable', reason: 'Participant suite failed' });
    expect(Object.keys(report.participant.raw)).toEqual(['suite']);
    const calls = await readFile(join(bin, 'calls'), 'utf8');
    expect(calls).not.toContain('"sha256:measurement-fixture","mutation"');
  });

  test('Changed-line and changed-branch coverage counts come from participant tests alone. [AC0003.3]', () => {
    // The seed test only calls greeting. The private tests exercise both farewell
    // name paths. The one-line farewell and unimported constant are both eligible.
    expect(report.participant.coverage).toEqual({
      status: 'measured', lines: { covered: 0, eligible: 2 }, branches: { covered: 0, eligible: 3 },
    });
  });

  test('One vanilla launch saves behavioural results, participant measurements and delivery cost for the captured revision. [AC0004.1]', async () => {
    expect(await checked('git', ['--git-dir', report.remote, 'rev-parse', 'main'])).toBe(report.snapshot.sha);
    expect(report.startingSha).not.toBe(report.snapshot.sha);
    expect(report).toMatchObject({
      completion: 'completed', workflow: 'vanilla', workload: 'farewell',
      evaluation: { newScenarios: { passed: 3, total: 3 }, regressions: { count: 0, ids: [] } },
      participant: { image: 'sha256:measurement-fixture', suite: { failed: 2 }, coverage: { status: 'measured' } },
      pins: { nodeImage, vitest: '5.0.3', coverageV8: '5.0.3', stryker: '10.0.0' },
      session: { tokens: { input_tokens: 30, output_tokens: 22, cache_creation_input_tokens: 14, cache_read_input_tokens: 46 } },
    });
    expect(report.deliveryMs).toBeGreaterThan(0);
    expect(report.evaluatorMs).toBeGreaterThan(0);
    const raw = await json(report.participant.raw.suite);
    expect(JSON.parse(raw.stdout).suite.numFailedTests).toBe(2);
    expect((await stat(report.participant.raw.suite)).mode & 0o777).toBe(0o600);
  });

  test('A credential-free replay measures the saved submission and preserves the original report. [AC0004.2]', async () => {
    const original = await readFile(file);
    // Advance main to a revision that cannot pass the private or participant suite.
    const newer = await checkout(report.remote, join(store, 'later'), report.snapshot.sha);
    await writeFile(join(newer.files, 'src/greeting.ts'), 'throw new Error("different revision");\n');
    const head = await capture(newer, report.snapshot.sha, 'later');
    expect(head.sha).not.toBe(report.snapshot.sha);
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
    await writeFile(join(bin, 'calls'), '');
    expect(await main(['--replay', id])).toBe(0);
    const [name] = (await readdir(join(store, 'runs', id))).filter(name => /^replay-.+\.json$/.test(name));
    const replay = await json(join(store, 'runs', id, name));
    expect(replay).toMatchObject({
      runId: id, stepId: report.stepId, trajectoryId: report.trajectoryId, session: report.session,
      startingSha: report.startingSha, submittedSha: report.snapshot.sha, developmentBenchmark: report.benchmark,
      deliveryMs: report.deliveryMs, evaluation: report.evaluation,
      participant: { suite: report.participant.suite, coverage: report.participant.coverage, mutation: report.participant.mutation },
    });
    expect(replay.participant.raw.suite).not.toBe(report.participant.raw.suite);
    expect(await readFile(file)).toEqual(original);
    const calls = await readFile(join(bin, 'calls'), 'utf8');
    expect(calls).not.toMatch(/"--detach"|"exec"|katatay-farewell:2\.1\.316/);
  }, 60000);

  test('A participant measurement infrastructure failure leaves the completed behavioural results retrievable. [AC0004.3]', async () => {
    const before = await readdir(join(store, 'runs', id));
    const response = join(bin, 'suite-response.json');
    await writeFile(response, JSON.stringify({ code: 125, stdout: '', stderr: 'measurement engine offline' }));
    try {
      expect(await main(['--replay', id])).toBe(1);
      const [name] = (await readdir(join(store, 'runs', id))).filter(name => !before.includes(name) && name.endsWith('.json'));
      const saved = await json(join(store, 'runs', id, name));
      expect(saved.evaluation).toEqual(report.evaluation);
      const reason = 'Error: suite container exited 125: measurement engine offline';
      expect(saved.participant.infrastructureErrors).toEqual([reason]);
      for (const field of ['suite', 'coverage', 'mutation']) {
        expect(saved.participant[field]).toEqual({ status: 'unavailable', reason });
      }
      expect((await json(saved.participant.raw.suite)).code).toBe(125);
    } finally { await rm(response); }
  }, 30000);
});

test('A suite collecting zero tests is distinguishable from a suite that fails to start. [AC0003.2]', async () => {
  const { remote, sha, tree } = await trajectory(store, 'collection');
  const testFile = join(tree.files, 'src/greeting.test.ts');
  await rm(testFile);
  const empty = await capture(tree, sha, 'empty');
  const measure = async (revision: string) => {
    const result = pendingMeasurements();
    await measureParticipant(remote, sha, revision, join(store, revision), result, async () => {});
    expect(result.infrastructureErrors).toEqual([]);
    return result;
  };
  expect((await measure(empty.sha)).suite).toEqual({ status: 'no_tests', passed: 0, failed: 0, skipped: 0, failingNames: [] });
  await writeFile(testFile, "throw new Error('collection was interrupted');\n");
  const broken = await capture(tree, empty.sha, 'broken');
  expect((await measure(broken.sha)).suite).toMatchObject({ status: 'startup_error', reason: expect.stringContaining('collection was interrupted') });
}, 30000);

test('A completed mutation measurement with zero survivors retains its measured total. [AC0003.5]', async () => {
  const { remote, sha, tree } = await trajectory(store, 'mutation');
  await writeFile(join(tree.files, 'src/answer.ts'), "export const answer = 'farewell';\n");
  await writeFile(join(tree.files, 'src/answer.test.ts'), [
    "import { test, expect } from 'vitest';", "import { answer } from './answer.ts';",
    "test('returns the literal answer', () => expect(answer).toBe('farewell'));",
  ].join('\n'));
  const submitted = await capture(tree, sha, 'answer');
  const result = pendingMeasurements();
  await measureParticipant(remote, sha, submitted.sha, join(store, 'mutants'), result, async () => {});
  expect(result.infrastructureErrors).toEqual([]);
  expect(result.suite).toMatchObject({ status: 'passed', passed: 2 });
  expect(result.mutation).toEqual({ status: 'measured', surviving: 0, killed: 1, total: 1, outcomes: { Killed: 1 } });
}, 60000);
