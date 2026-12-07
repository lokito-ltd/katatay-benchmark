import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { check, register } from '../../src/evaluation/private-test.ts';
import * as product from '../../src/evaluation/product-call.ts';
import { json, tempStore } from '../support/store.ts';

const collect = vi.hoisted(() => vi.fn<(id: string, run: () => Promise<void>) => void>());
vi.mock('vitest', async importOriginal => ({ ...await importOriginal<typeof import('vitest')>(), test: collect }));
let store: string;
beforeEach(async () => {
  store = await tempStore();
  collect.mockClear();
  vi.stubEnv('FAREWELL_EVIDENCE', store);
  vi.stubEnv('FAREWELL_FILES', '/submission');
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await rm(store, { recursive: true, force: true }); });

it('runs the authored assertion with only its public arguments and records the observed value', async () => {
  const transport = vi.spyOn(product, 'callProduct').mockResolvedValue({ code: 0, stdout: 'product log\n{"value":3}', stderr: '' });
  register('stable', 2, async () => ({ default: check(async call => { expect(await call('sum', 1, 2)).toBe(3); }) }));
  const [id, execute] = collect.mock.calls[0];
  expect(id).toBe('stable');
  await execute();
  expect(transport).toHaveBeenCalledWith('/submission', { fn: 'sum', args: [1, 2] });
  expect(await json(join(store, 'stable.json'))).toEqual({ id, version: 2, status: 'passed', actual: 3 });
});

it.each([
  [125, '', 'engine offline', 'unavailable', 'engine offline'],
  [126, '', '', 'unavailable', 'Docker startup failed'],
  [127, '', '', 'unavailable', 'Docker startup failed'],
  [1, '', '', 'failed', 'Product process exited 1'],
  [0, '{"productError":"missing function"}', '', 'failed', 'missing function'],
  [0, 'invalid', '', 'failed', 'SyntaxError'],
  [0, '{"value":2}', '', 'failed', 'expected 2'],
] as const)('persists evaluator and product failures (%i, %s, %s)', async (code, stdout, stderr, status, reason) => {
  vi.spyOn(product, 'callProduct').mockResolvedValue({ code, stdout, stderr });
  register('example', 1, async () => ({ default: check(async call => { expect(await call('sample')).toBe(3); }) }));
  await expect(collect.mock.calls[0][1]()).rejects.toThrow();
  expect(await json(join(store, 'example.json'))).toMatchObject({ id: 'example', version: 1, status, reason: expect.stringContaining(reason) });
});

it('records an invalid private module as unavailable', async () => {
  register('broken', 1, async () => ({ default: undefined as never }));
  await expect(collect.mock.calls[0][1]()).rejects.toThrow('Private test must export a check');
  expect(await json(join(store, 'broken.json'))).toMatchObject({ status: 'unavailable' });
});

it('mounts both product revisions and sends only the public trace to the offline orders evaluator', async () => {
  vi.stubEnv('ORDER_STEP','3');
  vi.stubEnv('ORDER_PREVIOUS','/prior-product');
  const host = await import('../../src/process.ts');
  const transport = vi.spyOn(host,'run').mockResolvedValue({code:0,stdout:'{"value":[{"ok":true}]}',stderr:''});
  const trace = [{previous:true,command:{type:'health'}}];
  register('order',1,async()=>({default:check(async call=>{
    expect(await call('orders',trace)).toEqual([{ok:true}]);
  })}));
  await collect.mock.calls[0][1]();
  const [program,args] = transport.mock.calls[0];
  expect(program).toBe('docker');
  expect(args).toEqual(expect.arrayContaining(['--rm','--network=none','--read-only','--pids-limit=64','--cap-drop=ALL','--cap-add=KILL',
    '--security-opt=no-new-privileges','type=bind,src=/submission,dst=/product,readonly','type=bind,src=/prior-product,dst=/previous,readonly',
    'ORDER_STEP=3',host.nodeImage]));
  expect(args.at(-1)).toBe(JSON.stringify(trace));
  expect(args.filter(a=>a.startsWith('type=bind,'))).toHaveLength(3);
  expect(args).toContainEqual(expect.stringMatching(/orders-runtime,dst=\/runtime,readonly$/));
  expect(await json(join(store,'order.json'))).toMatchObject({status:'passed'});
});

it('records an order-controller crash as unavailable and a rejected predecessor setup as its own outcome', async () => {
  vi.stubEnv('ORDER_STEP','3');
  const transport = vi.spyOn(await import('../../src/evaluation/order-call.ts'),'orderCall');
  transport.mockResolvedValueOnce({code:1,stdout:'',stderr:'controller exited'})
    .mockResolvedValueOnce({code:0,stdout:'{"value":[{"error":"unsupported"}]}',stderr:''});
  register('historic',1,async()=>({default:check(async call=>{
    await call('orders',[]);
    throw Object.assign(new Error('old driver rejected setup'),{name:'HistoricalSetupError'});
  })}));
  const execute = collect.mock.calls[0][1];
  await expect(execute()).rejects.toThrow('controller exited');
  expect(await json(join(store,'historic.json'))).toMatchObject({status:'unavailable'});
  await expect(execute()).rejects.toThrow('old driver rejected setup');
  expect(await json(join(store,'historic.json'))).toMatchObject({status:'predecessor_failed'});
});
