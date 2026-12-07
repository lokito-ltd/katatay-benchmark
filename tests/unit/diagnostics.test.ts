import { mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { evidenceRoot, launch, main, replay } from '../../src/bench.ts';
import { callProduct, score } from '../../src/evaluation/score.ts';
import { summarize } from '../../src/evaluation/scenarios.ts';
import { capture } from '../../src/isolation/trajectory.ts';
import { conductSession, model, readTurn } from '../../src/operator/session.ts';
import { checked, nodeImage, root, run } from '../../src/process.ts';
import { installDockerFixture, json, tempStore, trajectory } from '../support/store.ts';

let store: string;
beforeEach(async () => { store = await tempStore() });
afterEach(async () => { vi.unstubAllEnvs(); await rm(store,{recursive:true,force:true}) });

test('refuses mixed launch and replay options and storage inside the checkout', async () => {
  await expect(main(['--workflow','vanilla','--workload','farewell','--replay','bad'])).rejects.toThrow('Use --workflow');
  const uuid = '510d75dc-f50e-4625-bea6-fa24b56a6f0b';
  for (const id of ['../other', 'extra' + uuid, uuid + 'extra']) {
    await expect(replay(store, id)).rejects.toThrow('Invalid run ID');
  }
  await symlink(root,join(store,'repo'));
  vi.stubEnv('FAREWELL_STORE', root);
  await expect(evidenceRoot()).rejects.toThrow('outside');
  vi.stubEnv('FAREWELL_STORE',join(store,'repo','inside'));
  await expect(evidenceRoot()).rejects.toThrow('outside');
  vi.stubEnv('FAREWELL_STORE',join(store,'new','store'));
  expect(await evidenceRoot()).toMatch(/new\/store$/);
});

test.each([
  ['--workflow', '', '--workload', 'farewell'],
  ['--workflow', 'prompt', '--workload', 'farewell'],
  ['--workflow', 'vanilla', '--workload', 'unknown'],
])('rejects an unsupported workflow or workload before launch (%s %s %s %s)', async (...args) => {
  vi.stubEnv('FAREWELL_STORE', store);
  await expect(main(args)).rejects.toThrow('Use --workflow');
  expect(await readdir(store)).toEqual([]);
});

test('records the missing token separately from an unchanged capture and missing exports', async () => {
  const bin = await installDockerFixture(store);
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  expect(await main(['--workflow','vanilla','--workload','farewell'])).toBe(1);
  const calls = await readFile(join(bin, 'calls'), 'utf8');
  const commands: string[][] = calls.trim().split('\n').map(line => JSON.parse(line));
  expect(commands.filter(args => args[0] === 'build')).toEqual([['build', '-q', expect.stringMatching(/\/image$/)]]);
  expect(calls).not.toMatch(/"(?:inspect|exec|--detach)"/);
  const [id] = await readdir(join(store,'runs'));
  const result = await json(join(store,'runs',id,'result.json'));
  expect(result.errors, JSON.stringify(result.baseline)).toEqual([]);
  expect(result).toMatchObject({completion:'missing_credential',credentialAvailable:false,session:null,
    snapshot:{status:'unchanged',sha:result.startingSha}, evaluation:{active:{passed:2,total:5},status:'scored'}});
},20000);

test.each(['unavailable','wrong-version','stop-error'])('records infrastructure failure for %s', async mode => {
  const bin = await installDockerFixture(store);
  await writeFile(join(bin,'mode'),mode);
  const result = await launch(store);
  expect(result.errors.length).toBeGreaterThan(0);
  if (mode==='unavailable') {
    expect(result.baseline.every(s=>s.status==='unavailable' && s.reason?.includes('engine offline'))).toBe(true);
    expect(result.evaluation).toBeNull();
    await expect(replay(store,result.runId)).rejects.toThrow('no captured revision');
  } else if (mode==='wrong-version') {
    expect(result.completion).toBe('infrastructure_error');
    expect(result.errors[0]).toContain('version mismatch');
    expect(result.snapshot.status).toBe('unchanged');
  } else {
    expect(result.errors[0]).toContain('Could not confirm');
    expect(result.snapshot.sha).toBeNull();
    expect(dirname(result.recoveryWorkspace!)).toBe(join(await realpath(store), 'runs', result.runId));
    expect(await readdir(result.recoveryWorkspace!)).toContain('checkout');
  }
},20000);

test('distinguishes an uncollectable private suite and a missing Git revision', async () => {
  const {remote,sha} = await trajectory(store);
  const bad = await score(remote,'no-such-commit',true);
  expect(bad).toHaveLength(2);
  expect(bad.every(s=>s.status==='unavailable' && s.reason?.includes('git exited'))).toBe(true);
  const failing = vi.spyOn(await import('../../src/process.ts'),'run').mockResolvedValueOnce({code:1,stdout:'',stderr:'startup'});
  try {
    const missing = await score(remote,sha,false);
    expect(missing).toHaveLength(5);
    expect(missing.every(s=>s.status==='unavailable' && s.reason === 'Trusted Vitest evaluator produced no observation (exit 1)')).toBe(true);
  } finally { failing.mockRestore() }
});

test('only public inputs and read-only mounts reach the evaluator container', async () => {
  const spy = vi.spyOn(await import('../../src/process.ts'),'run').mockResolvedValue({code:0,stdout:'',stderr:''});
  try {
    await callProduct('/isolated/product',{ fn: 'farewell', args: ['Ada', 'See you'] });
    const [program,args] = spy.mock.calls[0];
    expect(program).toBe('docker');
    expect(args[0]).toBe('run');
    expect(args).toEqual(expect.arrayContaining(['--rm', '--cap-drop=ALL', '--security-opt=no-new-privileges']));
    expect(args[args.indexOf('--user') + 1]).toBe('node');
    expect(args[args.indexOf('--workdir') + 1]).toBe('/product');
    expect(args.filter((_, i) => args[i - 1] === '--mount')).toEqual([
      'type=bind,src=/isolated/product,dst=/product,readonly',
      'type=bind,src=' + join(root, 'src/evaluation/caller.mjs') + ',dst=/caller.mjs,readonly',
    ]);
    expect(args.slice(-5)).toEqual([nodeImage, 'node', '/caller.mjs', 'farewell', '["Ada","See you"]']);
    expect(args).toContain('--network=none');
    expect(args).toContain('--read-only');
    expect(args.join(' ')).not.toContain('See you, Ada!');
  } finally { spy.mockRestore() }
});

test('excludes unavailable, previously failing and revised scenarios from regressions', () => {
  const previous = [{id:'a',version:1,status:'failed'},{id:'b',version:1,status:'passed'},
    {id:'c',version:1,status:'passed'}] as const;
  expect(summarize([{...previous[0]}, {...previous[1],version:2,status:'failed'}, {...previous[2],status:'unavailable'}],
    [...previous])).toMatchObject({status:'infrastructure_error',regressions:{count:0,ids:[]}});
});

test('fails closed on wrong session and unexpected models while preserving reported usage', async () => {
  const parse = (events: object[], code=0) => readTurn({code,stdout:events.map(e=>JSON.stringify(e)).join('\n'),stderr:''},'s');
  const result = {type:'result',session_id:'s',subtype:'success',usage:{input_tokens:0,output_tokens:'?',metadata:1}};
  const event = {type:'assistant',message:{model}};
  expect(parse([event,{...event,message:{model:'<synthetic>'}},{...event,parent_tool_use_id:'child',message:{model:'aux'}},result]))
    .toMatchObject({status:'completed',models:[model],usage:{input_tokens:0}});
  expect(parse([event,{...result,session_id:'other'}]).status).toBe('session_mismatch');
  expect(parse([event, { ...result, total_cost_usd: 0.125 }]).reportedCostUsd).toBe(0.125);
  expect(parse([event, { ...result, total_cost_usd: 0 }]).reportedCostUsd).toBe(0);
  expect(parse([event, result]).reportedCostUsd).toBeNull();
  expect(parse([result]).status).toBe('model_mismatch');
  expect(parse([event,{...event,message:{model:'other'}},result]).status).toBe('model_mismatch');
  expect(parse([{...event,message:{model:'other'}},result]).status).toBe('model_mismatch');
  expect(parse([event,{...result,subtype:'error'}]).status).toBe('incomplete');
  expect(parse([],1)).toMatchObject({sessionId:null,status:'incomplete'});
  const malformed = await conductSession(async()=>({code:0,stdout:'unreadable',stderr:''}));
  expect(malformed).toMatchObject({status:'interrupted',tokens:{},turns:[{sessionId:null, models:[], usage:{}, exitCode:null}]});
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
  expect(result.stderr).toContain('Use --workflow <vanilla|prompt-guardrails|katatay> --workload <farewell|orders> [--steps N], --resume <trajectory-id>, --replay <run-id>, or --compare <id1,id2,id3>');
});
