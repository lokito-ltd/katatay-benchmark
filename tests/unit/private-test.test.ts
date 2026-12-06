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
