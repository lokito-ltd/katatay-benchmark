// This module runs in the trusted Vitest process. Only callProduct crosses into the submission.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from 'vitest';
import { orderCall } from './order-call.ts';
import { callProduct } from './product-call.ts';
import type { Observation } from './scenarios.ts';

export { expect };
type Call = (fn: string, ...args: unknown[]) => Promise<unknown>;
type Check = (call: Call) => Promise<void>;
export const check = (assertions: Check) => assertions;

export function register(id: string, version: number, load: () => Promise<{ default: Check }>) {
  test(id, async () => {
    const observation: Observation = { id, version, status: 'unavailable' };
    const call: Call = async (fn, ...args) => {
      observation.status = 'unavailable';
      const orders = Boolean(process.env.ORDER_STEP) && fn === 'orders';
      const output = orders
        ? await orderCall(args[0])
        : await callProduct(process.env.FAREWELL_FILES!, { fn, args });
      if ([125, 126, 127].includes(output.code) || /connect to the docker|cannot connect to the docker/i.test(output.stderr)) throw new Error(output.stderr.trim() || 'Docker startup failed');
      if (orders && output.code !== 0) throw new Error('Orders evaluator exited ' + output.code + ': ' + output.stderr.trim().slice(-1000));
      observation.status = 'failed';
      if (output.code !== 0) throw new Error('Product process exited ' + output.code + ': ' + output.stderr.trim().slice(-1000));
      const reply = JSON.parse(output.stdout.trim().split('\n').at(-1)!);
      if (reply.productError) throw new Error(reply.productError);
      observation.actual = reply.value;
      return reply.value;
    };
    try {
      const { default: assertions } = await load();
      if (typeof assertions !== 'function') throw new Error('Private test must export a check');
      observation.status = 'failed';
      await assertions(call);
      observation.status = 'passed';
    } catch (error) {
      if (error instanceof Error && error.name === 'HistoricalSetupError') observation.status = 'predecessor_failed';
      observation.reason = String(error);
      throw error;
    } finally {
      await writeFile(join(process.env.FAREWELL_EVIDENCE!, id + '.json'), JSON.stringify(observation));
    }
  });
}
