// This module runs in the trusted Vitest process. Only callProduct crosses into the submission.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from 'vitest';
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
      const output = await callProduct(process.env.FAREWELL_FILES!, { fn, args });
      if ([125, 126, 127].includes(output.code)) throw new Error(output.stderr.trim() || 'Docker startup failed');
      observation.status = 'failed';
      if (output.code !== 0) throw new Error('Product process exited ' + output.code);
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
      observation.reason = String(error);
      throw error;
    } finally {
      await writeFile(join(process.env.FAREWELL_EVIDENCE!, id + '.json'), JSON.stringify(observation));
    }
  });
}
