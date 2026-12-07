import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { readReleases, validateSuite } from '../../src/evaluation/workload.ts';
import { tempStore } from '../support/store.ts';

let dir: string;
let steps: string;
let suiteDir: string;
beforeEach(async () => {
  dir = await tempStore();
  steps = join(dir, 'steps');
  suiteDir = join(steps, '01_first', 'tests');
  await mkdir(suiteDir, { recursive: true });
  await writeFile(join(steps, '01_first', 'prompt.json'), JSON.stringify({ id: 'first', prompt: 'First release' }));
  await writeFile(join(suiteDir, 'stable_name.ts'), 'const ignored = 3; export const seed = false;');
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

test.each([0, -1, 1.5, Number.NaN, 2])('refuses an invalid requested count (%s)', async count => {
  await expect(readReleases(count, dir)).rejects.toThrow('Invalid step count');
});

test.each(['first', '0_first', '99999999999999999999_first'])('refuses invalid step folder %s', async name => {
  await rename(join(steps, '01_first'), join(steps, name));
  await expect(readReleases(1, dir)).rejects.toThrow('Invalid step folder');
});

test('refuses two spellings of the same release number', async () => {
  await mkdir(join(steps, '1_duplicate'));
  await expect(readReleases(1, dir)).rejects.toThrow('Duplicate step order');
});

test.each([
  { id: 'first', prompt: 'Duplicate' }, { id: 1, prompt: 'Wrong type' }, { id: '   ', prompt: 'Blank' },
  { id: 'second', prompt: 2 }, { id: 'second', prompt: ' ' },
])('validates the public identity and prompt (%j)', async definition => {
  await mkdir(join(steps, '02_second'));
  await writeFile(join(steps, '02_second', 'prompt.json'), JSON.stringify(definition));
  await expect(readReleases(2, dir)).rejects.toThrow('Invalid or duplicate release');
});

test('ignores directories and notes and refuses a step without a private test', async () => {
  await rename(join(suiteDir, 'stable_name.ts'), join(suiteDir, 'notes.md'));
  await mkdir(join(suiteDir, 'nested.ts'));
  await expect(readReleases(1, dir)).rejects.toThrow('Empty private suite');
});

test.each(['stable_name.test.ts', '!invalid.ts'])('refuses ambiguous or invalid test filename %s', async filename => {
  await writeFile(join(suiteDir, filename), '');
  await expect(readReleases(1, dir)).rejects.toThrow('Invalid or duplicate test identity');
});

test.each([
  ['version = 0', 'test version'], ['version = 1.5', 'test version'], ['version = Number("2")', 'test version'], ['seed = 1', 'seed flag'],
])('validates literal metadata without evaluating test code (%s)', async (field, error) => {
  await writeFile(join(suiteDir, 'stable_name.ts'), 'export const ' + field + ';');
  await expect(readReleases(1, dir)).rejects.toThrow('Invalid ' + error);
});

test('the digest covers the selected test bytes and nested TypeScript helper bytes', async () => {
  const helpers = join(dir, 'helpers/shared');
  await mkdir(helpers, { recursive: true });
  await writeFile(join(helpers, 'values.ts'), 'export const value = 2;');
  await writeFile(join(helpers, 'description.md'), 'author notes');
  const [{ suite }] = await readReleases(1, dir);
  expect(suite.cases).toMatchObject([{ id: 'stable_name', version: 1, seed: false }]);
  expect(suite.files['helpers/shared/values.ts']).toBe('export const value = 2;');
  expect(suite.files).not.toHaveProperty('helpers/shared/description.md');
  validateSuite(suite);
  const edited = structuredClone(suite);
  edited.cases[0].source += '\n';
  expect(() => validateSuite(edited)).toThrow('digest mismatch');
  suite.files['helpers/shared/values.ts'] += '\n';
  expect(() => validateSuite(suite)).toThrow('digest mismatch');
});

test('freezes the declared adapters on both sides of a release without changing its private suite',async () => {
  await mkdir(join(dir,'seed/runtime'),{recursive:true});
  await mkdir(join(dir,'providers'));
  await writeFile(join(dir,'seed/runtime/driver.mjs'),'// public driver');
  await writeFile(join(dir,'providers','one.mjs'),'// adapter one');
  await writeFile(join(dir,'providers','two.mjs'),'// adapter two');
  const first = {id:'initial',prompt:'First public change',provider:'one.mjs'};
  await writeFile(join(steps,'01_first/prompt.json'),JSON.stringify(first));
  await mkdir(join(steps,'04_upgrade/tests'),{recursive:true});
  await writeFile(join(steps,'04_upgrade/tests/stable_name.ts'),'const ignored = 3; export const seed = false;');
  await writeFile(join(steps,'04_upgrade/prompt.json'),JSON.stringify({...first,id:'upgraded',provider:'two.mjs',review:'Review the adapter.'}));
  const [a,b] = await readReleases(undefined,dir);
  expect(a.orders).toEqual({step:1,provider:'// adapter one',previousProvider:'// adapter one'});
  expect(b.orders).toEqual({step:4,provider:'// adapter two',previousProvider:'// adapter one'});
  expect(a.review).toBeUndefined();
  expect(b.review).toBe('Review the adapter.');
  expect(b.suite.files['src/evaluation/orders-runtime/driver.mjs']).toBe('// public driver');
  expect(b.suite.digest).toBe(a.suite.digest);
});

test.each([{review:''},{review:123},{provider:'../provider.mjs'},{provider:true}])('rejects invalid release metadata %j',async field => {
  await writeFile(join(steps,'01_first/prompt.json'),JSON.stringify({id:'step',prompt:'Public task',...field}));
  await expect(readReleases(1,dir)).rejects.toThrow(/Invalid (review|provider)/);
});
