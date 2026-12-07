import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from 'vitest';
import { EvaluationUnavailable, withService, type Request } from './http.ts';
import type { Observation } from './scenarios.ts';

export { expect };
export type { Request } from './http.ts';
type Check = (request: Request) => Promise<void>;
export const check = (assertions: Check) => assertions;

export function register(id: string, version: number, load: () => Promise<{ default: Check }>) {
  test(id, async () => {
    const observation: Observation = { id, version, status: 'unavailable' };
    try {
      const { default: assertions } = await load();
      if (typeof assertions !== 'function') throw new Error('Private test must export a check');
      observation.status = 'failed';
      await withService(process.env.BENCH_SUBMISSION!, assertions);
      observation.status = 'passed';
    } catch (error) {
      if (error instanceof EvaluationUnavailable) observation.status = 'unavailable';
      observation.reason = String(error);
      throw error;
    } finally {
      await writeFile(join(process.env.BENCH_EVIDENCE!, id + '.json'), JSON.stringify(observation));
    }
  });
}
