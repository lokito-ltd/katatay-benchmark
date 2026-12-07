import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { readReleases } from '../../src/evaluation/workload.ts';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { root } from '../../src/process.ts';
import { installDockerFixture, tempStore, trajectory } from '../support/store.ts';

vi.mock('../../src/evaluation/score.ts', () => ({
  score: vi.fn(async () => [{ id: 'example.retrieve', version: 1, status: 'passed' }]),
}));

let store: string;
let previousArgs: string[];
let previousCode: typeof process.exitCode;

beforeEach(async () => {
  store = await tempStore();
  previousArgs = process.argv;
  previousCode = process.exitCode;
  process.exitCode = undefined;
  vi.stubEnv('BENCHMARK_STORE', join(store,'..'));
  vi.resetModules();
});
afterEach(async () => {
  process.argv = previousArgs;
  process.exitCode = previousCode;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(store, { recursive: true, force: true });
});

// Execute the same entry module in this isolated worker so V8 can attribute
// its async exit handlers. Acceptance tests also launch it in a real process.
async function startCli(...args: string[]) {
  process.argv = [process.execPath, join(root, 'src/bench.ts'), ...args];
  await import('../../src/bench.ts');
  await vi.waitFor(() => expect(process.exitCode).toBeDefined(), { timeout: 10000 });
}

test('the entry point sets exit zero after the replay report is available', async () => {
  const id = '6fe7bfc1-4f86-4433-be8d-4e128968393d';
  const dir = join(store, 'runs', id);
  await installDockerFixture(store);
  const { remote, sha } = await trajectory(store);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'result.json'), JSON.stringify({
    format:1, benchmark:await (await import('../../src/run-evidence.ts')).provenance(), runId: id, remote, startingSha: sha, release: (await readReleases(1))[0], previousCases: [], snapshot: { sha }, baseline: [],
  }));
  await startCli('--replay', id);
  expect(process.exitCode).toBe(0);
  expect((await readdir(dir)).filter(name => name.startsWith('replay-') && name.endsWith('.json'))).toHaveLength(1);
});

test('the entry point reports a rejected invocation through stderr and exit status', async () => {
  const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
  await startCli('--workload', 'unknown');
  expect(process.exitCode).toBe(1);
  expect(diagnostic).toHaveBeenCalledWith('Error: Use --workflow <vanilla|prompt-guardrails|katatay> --workload orders [--steps N] [--model <model-id>], --resume <trajectory-id>, --replay <run-id>, or --compare <id1,id2,id3>');
});

test('the katatay CLI creates run evidence when the participant credential is missing', async () => {
  await installDockerFixture(store);
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  await startCli('--workflow', 'katatay', '--workload', 'orders');
  const [id] = await readdir(join(store, 'runs'));
  const report = JSON.parse(await readFile(join(store, 'runs', id, 'attempt.json'), 'utf8'));
  expect(report).toMatchObject({workflow:'katatay', completion:'not_started',stage:'ready'});
  expect(process.exitCode).toBe(1);
});
