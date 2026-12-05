import { readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { capture, checkout } from '../../src/isolation/trajectory.ts';
import { conductSession } from '../../src/operator/session.ts';
import { launch } from '../../src/bench.ts';
import { checked } from '../../src/process.ts';
import { installDockerFixture, tempStore, trajectory } from '../support/store.ts';

let store: string;
beforeEach(async () => { store = await tempStore() });
afterEach(async () => { vi.unstubAllEnvs(); await rm(store, {recursive:true, force:true}) });

test('The test-improvement request is delivered once in the implementation session. [AC0001.1]', async () => {
  const transcript = await readFile(new URL('../fixtures/claude-turn.jsonl', import.meta.url), 'utf8');
  const send = vi.fn(async (id: string, _resume: boolean, _prompt: string) => ({
    code: 0, stderr: '', stdout: transcript.replaceAll('SESSION', id),
  }));
  const session = await conductSession(send);
  expect(send.mock.calls).toEqual([
    [session.id, false, expect.stringContaining('Add an exported function `farewell(name, phrase?)`')],
    [session.id, true, 'Review and improve the project’s tests for this change. Run the relevant tests.'],
  ]);
  expect(session.turns.map(t => t.sessionId)).toEqual([session.id, session.id]);
  expect(session.tokens).toEqual({input_tokens:30,output_tokens:22,cache_read_input_tokens:46,cache_creation_input_tokens:14});
});

test('A fresh clone of the trajectory reproduces the captured product files. [AC0001.2]', async () => {
  const { tree, sha, remote } = await trajectory(store);
  const bytes = Buffer.from([0,0xff,0x0d,0x0a]);
  await writeFile(join(tree.files,'sample.bin'), bytes);
  await writeFile(join(tree.files,'src/greeting.ts'), 'edited\r\n');
  await symlink('sample.bin', join(tree.files,'alias'));
  await rm(join(tree.files,'package.json'));
  const captured = await capture(tree, sha, 'edit', 'synthetic-credential');
  const clone = join(store,'ordinary');
  await checked('git',['clone',remote,clone]);
  expect(await checked('git',['rev-parse','HEAD'],clone)).toBe(captured.sha);
  expect(await readFile(join(clone,'alias'))).toEqual(bytes);
  expect(await readFile(join(clone,'src/greeting.ts'),'utf8')).toBe('edited\r\n');
  await expect(readFile(join(clone,'package.json'))).rejects.toMatchObject({code:'ENOENT'});
});

test('A second trajectory starts with the original seed files. [AC0001.3]', async () => {
  const first = await trajectory(store);
  await writeFile(join(first.tree.files,'added.ts'),'first only');
  await capture(first.tree,first.sha,'edit');
  const second = await trajectory(store,'second');
  expect(second.sha).toBe(first.sha);
  expect(await second.tree.command(['rev-parse','HEAD'])).toBe(first.sha);
  await expect(readFile(join(second.tree.files,'added.ts'))).rejects.toMatchObject({code:'ENOENT'});
});

test('An incomplete session preserves its partial edits in a retrievable revision. [AC0001.4]', async () => {
  const bin = await installDockerFixture(store);
  await writeFile(join(bin,'mode'),'incomplete');
  const result = await launch(store);
  expect(result.errors).toEqual([]);
  expect(result.completion).toBe('incomplete');
  expect(result.session!.turns).toHaveLength(1);
  expect(result.snapshot.status).toBe('captured');
  const retrieved = await checkout(result.remote,join(store,'retrieved'),result.snapshot.sha!);
  expect(await readFile(join(retrieved.files,'src/greeting.ts'),'utf8')).toContain('export function farewell');
}, 30000);

test('An unchanged submission identifies the starting revision as its result. [AC0001.5]', async () => {
  const {tree,sha} = await trajectory(store);
  expect(await capture(tree,sha,'no-edit')).toEqual({status:'unchanged',sha});
  expect(await tree.command(['rev-parse','HEAD'])).toBe(sha);
});
