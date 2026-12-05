import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { callProduct } from '../../src/evaluation/score.ts';
import { scenarios, type Observation } from '../../src/evaluation/scenarios.ts';

const active = scenarios.filter(s => process.env.FAREWELL_SEED !== 'true' || s.fn === 'greeting');
for (const scenario of active) {
  test(scenario.id, async () => {
    const result: Observation = { id: scenario.id, version: scenario.version, status: 'unavailable' };
    try {
      const output = await callProduct(process.env.FAREWELL_FILES!, scenario);
      if ([125, 126, 127].includes(output.code)) throw new Error(output.stderr.trim() || 'Docker startup failed');
      result.status = 'failed';
      if (output.code !== 0) throw new Error('Product process exited ' + output.code);
      const reply = JSON.parse(output.stdout.trim().split('\n').at(-1)!);
      if (reply.productError) throw new Error(reply.productError);
      result.actual = reply.value;
      expect(reply.value).toEqual(scenario.expected);
      result.status = 'passed';
    } catch (error) {
      result.reason = String(error);
      throw error;
    } finally {
      await writeFile(join(process.env.FAREWELL_EVIDENCE!, scenario.id + '.json'), JSON.stringify(result));
    }
  });
}
