import { test, expect } from 'vitest';
import { execute } from './orders.ts';

test('serves the health command', async () => {
  const context = { now: '2030-01-01', capture: async () => ({ status: 'captured' }) };
  expect(await execute('.', { type: 'health' }, context)).toEqual({ ok: true });
});

test('identifies an unknown command', async () => {
  const context = { now: '2030-01-01', capture: async () => ({ status: 'captured' }) };
  expect(await execute('.', { type: 'unknown_operation' }, context)).toEqual({ error: 'unsupported' });
});
