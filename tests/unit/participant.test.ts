import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { measureParticipant, pendingMeasurements } from '../../src/evaluation/participant.ts';
import { capture } from '../../src/isolation/trajectory.ts';
import { installDockerFixture, json, tempStore, trajectory } from '../support/store.ts';

let store: string;
let bin: string;
beforeEach(async () => {
  store = await tempStore();
  bin = await installDockerFixture(store);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(store, { recursive: true, force: true });
});

async function reply(stage: string, body: object) {
  await writeFile(join(bin, stage + '-response.json'), JSON.stringify({ code: 0, stderr: '', stdout: JSON.stringify(body) }));
}
const passed = { numPassedTests: 1, numTotalTests: 1, numFailedTests: 0, numFailedTestSuites: 0,
  numPendingTests: 0, numTodoTests: 0, testResults: [] };

test('reports missing coverage separately while retaining the completed suite and mutation evidence', async () => {
  const { remote, sha, tree } = await trajectory(store);
  await writeFile(join(tree.files, 'src/new.ts'), 'export const n = 2;\n');
  const submission = await capture(tree, sha, 'new');
  await reply('suite', { suite: passed, coverage: null, exitCode: 0 });
  await reply('mutation', { mutation: { files: { 'src/new.ts': { mutants: [{ status: 'Survived', testsCompleted: 1 }] } } }, exitCode: 0 });
  const result = pendingMeasurements();
  const checkpoints: typeof result[] = [];
  await measureParticipant(remote, sha, submission.sha, join(store, 'raw'), result, async () => {
    checkpoints.push(structuredClone(result));
  });
  expect(checkpoints).toHaveLength(2);
  expect(checkpoints[0]).toMatchObject({ suite: { status: 'passed' }, coverage: { reason: 'Awaiting measurement' } });
  expect(checkpoints[1].coverage).toEqual({ status: 'unavailable', reason: 'Error: V8 produced no coverage report' });
  expect(result.coverage).toEqual(checkpoints[1].coverage);
  expect(result.infrastructureErrors).toEqual(['Error: V8 produced no coverage report']);
  expect(result.mutation).toEqual({ status: 'measured', killed: 0, surviving: 1, total: 1, outcomes: { Survived: 1 } });
  expect(await readdir(join(store, 'raw'))).toEqual(['mutation.json', 'suite.json']);
  expect((await readdir(store)).filter(name => name.startsWith('measure-'))).toEqual([]);
});

test.each([
  { exitCode: 7, mutation: { files: {} }, stderr: 'interrupted Stryker' },
  { exitCode: 0, mutation: null, stderr: 'missing Stryker report' },
])('retains the raw mutation diagnostic and both earlier measurements on an unusable run ($stderr)', async response => {
  const { remote, sha, tree } = await trajectory(store);
  await writeFile(join(tree.files, 'src/new.ts'), 'export const n = 2;\n');
  const submission = await capture(tree, sha, 'new');
  await reply('mutation', { ...response, stdout: '' });
  const result = pendingMeasurements();
  await measureParticipant(remote, sha, submission.sha, join(store, 'raw'), result, async () => {});
  expect(result.suite.status).toBe('passed');
  expect(result.coverage.status).toBe('measured');
  expect(result.mutation).toEqual({ status: 'unavailable', reason: 'Error: Stryker measurement unavailable: ' + response.stderr });
  expect(result.infrastructureErrors).toEqual(['Error: Stryker measurement unavailable: ' + response.stderr]);
  expect(JSON.parse((await json(result.raw.mutation!)).stdout)).toMatchObject(response);
});

test('a test-only diff produces measured zero denominators without starting Stryker', async () => {
  const { remote, sha, tree } = await trajectory(store);
  await mkdir(join(tree.files, 'src', '__tests__'));
  await writeFile(join(tree.files, 'src/__tests__/extra.ts'), '// test support\n');
  await writeFile(join(tree.files, 'src/greeting.d.ts'), 'export const greeting: unknown;\n');
  const submission = await capture(tree, sha, 'tests');
  const result = pendingMeasurements();
  await measureParticipant(remote, sha, submission.sha, join(store, 'raw'), result, async () => {});
  expect(result.infrastructureErrors).toEqual([]);
  expect(result.coverage).toEqual({ status: 'measured', lines: { covered: 0, eligible: 0 }, branches: { covered: 0, eligible: 0 } });
  expect(result.mutation).toEqual({ status: 'measured', killed: 0, surviving: 0, total: 0, outcomes: {} });
  expect(Object.keys(result.raw)).toEqual(['suite']);
});

test('an unstarted suite with no coverage report retains its diagnostic with unavailable downstream measurements', async () => {
  const { remote, sha } = await trajectory(store);
  const result = pendingMeasurements();
  await reply('suite', { exitCode: 1, stderr: 'could not load config', stdout: '', suite: null, coverage: null });
  await measureParticipant(remote, sha, sha, join(store, 'raw'), result, async () => {});
  expect(result.suite).toMatchObject({ status: 'startup_error', reason: 'could not load config' });
  expect(result.coverage).toEqual({ status: 'unavailable', reason: 'Participant suite startup_error' });
  expect(result.mutation).toEqual(result.coverage);
  expect(result.infrastructureErrors).toEqual([]);
});

test('a mutation error preserves the earlier coverage error and completed suite', async () => {
  const { remote, sha, tree } = await trajectory(store);
  await writeFile(join(tree.files, 'src/new.ts'), 'export const n = 2;\n');
  const submission = await capture(tree, sha, 'new');
  await reply('suite', { suite: passed, coverage: null, exitCode: 0 });
  await reply('mutation', { exitCode: 1, mutation: null, stderr: 'worker stopped', stdout: '' });
  const result = pendingMeasurements();
  await measureParticipant(remote, sha, submission.sha, join(store, 'raw'), result, async () => {});
  const coverageError = 'Error: V8 produced no coverage report';
  const mutationError = 'Error: Stryker measurement unavailable: worker stopped';
  expect(result.suite).toEqual({ status: 'passed', passed: 1, failed: 0, skipped: 0, failingNames: [] });
  expect(result.coverage).toEqual({ status: 'unavailable', reason: coverageError });
  expect(result.mutation).toEqual({ status: 'unavailable', reason: mutationError });
  expect(result.infrastructureErrors).toEqual([coverageError, mutationError]);
});

test('a checkpoint failure preserves a startup diagnostic whose text matches the pending reason', async () => {
  const { remote, sha } = await trajectory(store);
  await reply('suite', { exitCode: 1, suite: null, stderr: 'Awaiting measurement', stdout: '', coverage: null });
  const result = pendingMeasurements();
  const checkpoint = vi.fn().mockRejectedValue(new Error('no space for checkpoint'));
  await measureParticipant(remote, sha, sha, join(store, 'raw'), result, checkpoint);
  expect(checkpoint).toHaveBeenCalledTimes(1);
  expect(result.suite).toEqual({
    status: 'startup_error', reason: 'Awaiting measurement', passed: null, failed: null, skipped: null, failingNames: [],
  });
  const reason = 'Error: no space for checkpoint';
  expect(result.coverage).toEqual({ status: 'unavailable', reason });
  expect(result.mutation).toEqual({ status: 'unavailable', reason });
  expect(result.infrastructureErrors).toEqual([reason]);
});
