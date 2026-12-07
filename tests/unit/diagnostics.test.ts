import { mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { evidenceRoot, main, replay } from '../../src/bench.ts';
import { score } from '../../src/evaluation/score.ts';
import { summarize } from '../../src/evaluation/scenarios.ts';
import { capture } from '../../src/isolation/trajectory.ts';
import { model, readTurn } from '../../src/operator/session.ts';
import { checked, nodeImage, root, run } from '../../src/process.ts';
import { installDockerFixture, json, tempStore, trajectory } from '../support/store.ts';

let store: string;
beforeEach(async () => { store = await tempStore() });
afterEach(async () => { vi.unstubAllEnvs(); await rm(store,{recursive:true,force:true}) });

test('refuses mixed launch and replay options and storage inside the checkout', async () => {
  await expect(main(['--workflow','vanilla','--workload','orders','--replay','bad'])).rejects.toThrow('Use --workflow');
  const uuid = '510d75dc-f50e-4625-bea6-fa24b56a6f0b';
  for (const id of ['../other', 'extra' + uuid, uuid + 'extra']) {
    await expect(replay(store, id)).rejects.toThrow('Invalid run ID');
  }
  await symlink(root,join(store,'repo'));
  vi.stubEnv('BENCHMARK_STORE', root);
  await expect(evidenceRoot()).rejects.toThrow('outside');
  vi.stubEnv('BENCHMARK_STORE',join(store,'repo','inside'));
  await expect(evidenceRoot()).rejects.toThrow('outside');
  vi.stubEnv('BENCHMARK_STORE',join(store,'new','store'));
  expect(await evidenceRoot()).toMatch(/new\/store\/http-orders-v1$/);
});

test.each([
  ['--workflow', '', '--workload', 'orders'],
  ['--workflow', 'prompt', '--workload', 'orders'],
  ['--workflow', 'vanilla', '--workload', 'unknown'],
])('rejects an unsupported workflow or workload before launch (%s %s %s %s)', async (...args) => {
  vi.stubEnv('BENCHMARK_STORE', store);
  await expect(main(args)).rejects.toThrow('Use --workflow');
  expect(await readdir(store)).toEqual([]);
});

test('excludes unavailable, previously failing and revised scenarios from regressions', () => {
  const previous = [{id:'a',version:1,status:'failed'},{id:'b',version:1,status:'passed'},
    {id:'c',version:1,status:'passed'}] as const;
  expect(summarize([{...previous[0]}, {...previous[1],version:2,status:'failed'}, {...previous[2],status:'unavailable'}],
    [...previous])).toMatchObject({status:'infrastructure_error',regressions:{count:0,ids:[]}});
});

test('rejects accidental credential files, credential symlinks and nested Git metadata before staging', async () => {
  const {tree,sha} = await trajectory(store);
  const path = join(tree.files,'artifact');
  await writeFile(path,'sample-secret');
  await expect(capture(tree,sha,'step','sample-secret')).rejects.toThrow('Credential found');
  await rm(path);
  await symlink('sample-secret',path);
  await expect(capture(tree,sha,'step','sample-secret')).rejects.toThrow('Credential found');
  await rm(path);
  await checked('mkfifo', [path]);
  await expect(capture(tree, sha, 'step')).rejects.toThrow('Unsupported special file');
  await rm(path);
  await mkdir(join(tree.files,'.git'));
  await expect(capture(tree,sha,'step')).rejects.toThrow('Git metadata');
  expect(await tree.command(['rev-parse','origin/main'])).toBe(sha);
});

test('reports missing executables and command failures', async () => {
  await expect(run('/no-such-executable',[])).rejects.toMatchObject({code:'ENOENT'});
  const tail = 'B'.repeat(2000);
  const longError = "process.stderr.write('  A' + 'B'.repeat(2000) + '  '); process.exit(7)";
  await expect(checked(process.execPath, ['-e', longError])).rejects.toMatchObject({
    message: process.execPath + ' exited 7: ' + tail,
  });
  await expect(checked(process.execPath,['-e',"console.error('diagnostic');process.exit(9)"])).rejects.toThrow('exited 9: diagnostic');
});


test('the Node entry point prints a usage error and exits unsuccessfully', async () => {
  const result = await run(process.execPath, [join(root, 'src/bench.ts'), '--workload', 'unknown']);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain('Use --workflow <vanilla|prompt-guardrails|katatay> --workload orders [--steps N] [--model <model-id>], --resume <trajectory-id>, --replay <run-id>, or --compare <id1,id2,id3>');
});
