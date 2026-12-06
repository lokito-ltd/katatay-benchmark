import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readReleases } from '../../src/evaluation/workload.ts';
import { deliver, type Identity, type Schedule } from '../../src/sequence-attempt.ts';
import { checkout, initializeTrajectory } from '../../src/isolation/trajectory.ts';
import * as reports from '../../src/run-evidence.ts';
import * as native from '../../src/operator/katatay.ts';
import * as host from '../../src/process.ts';
import { conductSession } from '../../src/operator/session.ts';
import { json } from '../support/store.ts';
import { sequenceStore } from '../support/sequence.ts';

let store: string;
let bin: string;
let id: Identity;
let remote: string;
let dir: string;
let file: string;
const credential = 'local-fixture-token';
const schedule: Schedule = { releases: await readReleases(1), improvement: 'Improve tests.', engineeringInstructions: null };
beforeEach(async () => {
  ({ store, bin } = await sequenceStore('vanilla'));
  const trajectoryId = randomUUID();
  await mkdir(join(store, 'trajectories'));
  remote = join(store, 'trajectories', trajectoryId + '.git');
  const startingSha = await initializeTrajectory(remote, store);
  id = { trajectoryId, startingSha, runId: randomUUID(), step: 1, attempt: 1, stepId: randomUUID(), workflow: 'vanilla', scheduleDigest: 'schedule' };
  dir = join(store, 'runs', id.runId);
  file = join(dir, 'attempt.json');
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await rm(store, { recursive: true, force: true }); });

async function ready() {
  await expect(deliver(store, id, schedule)).rejects.toThrow('Development needs');
  return json(file);
}

test('an ambiguous improvement dispatch is closed and its partial product remains retrievable', async () => {
  id.workflow = 'katatay';
  const attempt = await ready();
  const tree = await checkout(remote, join(dir, 'checkout'), id.startingSha);
  await mkdir(join(tree.files, '.git'));
  await writeFile(join(tree.files, 'partial.txt'), 'participant work');
  const dispatches = [{ session: 'interrupted', prompt: schedule.improvement, result: null }];
  await writeFile(file, JSON.stringify({ ...attempt, stage: 'developing', startedAt: Date.now() - 10, dispatches }));
  await writeFile(join(bin, 'mode'), 'stop-error');
  await expect(deliver(store, id, schedule, credential)).rejects.toThrow('Cannot confirm previous participant stopped');
  expect((await json(file)).stage).toBe('developing');
  await writeFile(join(bin, 'mode'), '');
  await expect(deliver(store, id, schedule)).rejects.toThrow('unpublished product files');
  const saved = await deliver(store, id, schedule, credential);
  expect(saved.completion).toBe('infrastructure_error');
  expect(saved.dispatches).toEqual(dispatches);
  expect(saved.terminationReason).toContain('before delivery was checkpointed');
  expect(await host.checked('git', ['--git-dir', remote, 'show', saved.ref + ':partial.txt'])).toBe('participant work');
  expect(await readFile(join(bin, 'calls'), 'utf8')).not.toContain('"exec"');
});

test('a retained push intent finishes the original push without a development credential', async () => {
  const save = reports.save;
  const stop = vi.spyOn(reports, 'save').mockImplementation(async (path, value) => {
    await save(path, value);
    if ((value as { stage?: string }).stage === 'publishing') throw new Error('power loss before push');
  });
  await expect(deliver(store, id, schedule, credential)).rejects.toThrow('power loss before push');
  stop.mockRestore();
  const intent = await json(file);
  const calls = await readFile(join(bin, 'calls'));
  expect(await host.checked('git', ['--git-dir', remote, 'for-each-ref', intent.ref])).toBe('');
  const resumed = await deliver(store, id, schedule);
  expect(resumed.snapshot).toEqual(intent.intended);
  expect(await host.checked('git', ['--git-dir', remote, 'rev-parse', intent.ref])).toBe(intent.intended.sha);
  expect(await readFile(join(bin, 'calls'))).toEqual(calls);
  expect(await readdir(dir)).not.toContain('checkout');
});

test('a missing checkout cannot be published as a recovered attempt', async () => {
  const attempt = await ready();
  await writeFile(file, JSON.stringify({ ...attempt, stage: 'developing', startedAt: Date.now() }));
  const recovered = await deliver(store, id, schedule, credential);
  expect(recovered).toMatchObject({ stage: 'uncaptured', errors: ['Error: No recoverable checkout'], recoveryWorkspace: dir,
    snapshot: { status: 'unavailable', sha: null } });
});

test('the recovery journal must identify the expected remote, scenario versions and attempt before dispatch', async () => {
  const attempt = await ready();
  for (const corrupt of [{ remote: remote + '.other' }, { release: { ...attempt.release, task: 'other task' } }, { startingSha: 'wrong' }]) {
    await writeFile(file, JSON.stringify({ ...attempt, ...corrupt }));
    await expect(deliver(store, id, schedule, credential)).rejects.toThrow(/mismatch/);
  }
  expect(await readdir(bin)).not.toContain('calls');
});

test('recovery refuses a withdrawn publication, duplicate diagnostic ref and changed saved SHA', async () => {
  const report = await deliver(store, id, schedule, credential);
  const git = (...args: string[]) => host.checked('git', ['--git-dir', remote, ...args]);
  await git('update-ref', 'refs/heads/diagnostic/' + id.runId, report.snapshot.sha!);
  await expect(deliver(store, id, schedule)).rejects.toThrow('publication conflicts');
  await git('update-ref', '-d', 'refs/heads/diagnostic/' + id.runId);
  await writeFile(file, JSON.stringify({ ...report, snapshot: { ...report.snapshot, sha: id.startingSha } }));
  await expect(deliver(store, id, schedule)).rejects.toThrow('publication conflicts');
  await writeFile(file, JSON.stringify(report));
  await git('update-ref', '-d', report.ref);
  await expect(deliver(store, id, schedule)).rejects.toThrow('publication conflicts');
});

test.each(['missing', 'stale'])('a native completion with %s recording evidence publishes a diagnostic revision', async mode => {
  id.workflow = 'katatay';
  vi.spyOn(await import('../../src/operator/katatay-image.ts'), 'buildKatatayImage').mockResolvedValue('image');
  vi.spyOn(native, 'setupKatatay').mockImplementation(async (_tree, seed) => seed);
  vi.spyOn(native, 'developKatatay').mockImplementation(async (tree, _base, _target, _dir, _image, _token, evidence) => {
    if (mode === 'stale') {
      evidence.recorded = { event: 'recorded', seq: 9, payload: { treeFingerprint: 'recorded' } };
      evidence.indexTree = '0'.repeat(40);
    }
    await writeFile(join(tree.files, 'partial'), 'saved');
    return { id: randomUUID(), turns: [], status: 'completed', tokens: {}, version: 'fixture' };
  });
  const report = await deliver(store, id, schedule, credential);
  expect(report.completion).toBe('incomplete');
  expect(report.terminationReason).toContain(mode === 'missing' ? 'Missing native recording' : 'differs from the native recorded index');
  expect(await host.checked('git', ['--git-dir', remote, 'show', report.ref + ':partial'])).toBe('saved');
  expect(report.ref).toBe('refs/heads/diagnostic/' + id.runId);
});

test('a transport exception preserves unknown cost and stops before the improvement prompt', async () => {
  const onTurn = vi.fn();
  const result = await conductSession(async () => { throw new Error('transport lost'); }, {
    task: 'Task', improvement: 'Improve', container: 'test', onTurn,
  });
  expect(result).toMatchObject({ status: 'infrastructure_error', tokens: {}, turns: [{ prompt: 'Task', reportedCostUsd: null }] });
  expect(onTurn.mock.calls.map(call => call[1])).toEqual(['Task', 'Task']);
});

test('a stopped native container leaves a scannable checkout and a redacted infrastructure diagnostic', async () => {
  id.workflow = 'katatay';
  vi.spyOn(await import('../../src/operator/katatay-image.ts'), 'buildKatatayImage').mockResolvedValue('image');
  vi.spyOn(native, 'setupKatatay').mockImplementation(async (_tree, seed) => seed);
  vi.spyOn(native, 'developKatatay').mockImplementation(async tree => {
    await mkdir(join(tree.files, '.git'));
    await writeFile(join(tree.files, 'partial'), 'saved before transport failure');
    throw new Error('engine failed with ' + credential);
  });
  const saved = await deliver(store, id, schedule, credential);
  expect(saved.terminationReason).toBe('Error: engine failed with [redacted]');
  expect(saved.completion).toBe('infrastructure_error');
  expect(await host.checked('git', ['--git-dir', remote, 'show', saved.ref + ':partial'])).toBe('saved before transport failure');
  expect(await readFile(file, 'utf8')).not.toContain(credential);
});
