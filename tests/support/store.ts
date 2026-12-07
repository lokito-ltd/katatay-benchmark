import { chmod, copyFile, mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';
import { checkout, initializeTrajectory } from '../../src/isolation/trajectory.ts';

export async function tempStore() {
  const dir = join(await mkdtemp(join(tmpdir(), 'benchmark-test-')), 'http-orders-v1');
  await mkdir(dir);
  return dir;
}
export async function trajectory(store: string, name = 'product') {
  const remote = join(store, name + '.git');
  const sha = await initializeTrajectory(remote, store);
  return { remote, sha, tree: await checkout(remote, join(store, name), sha) };
}

export async function installDockerFixture(store: string) {
  const bin = join(store, 'bin');
  await mkdir(bin);
  const fixture = (name: string) => fileURLToPath(new URL('../fixtures/' + name, import.meta.url));
  const docker = join(bin, 'docker');
  await copyFile(fixture('docker.cjs'), docker);
  await chmod(docker, 0o700);
  await copyFile(fixture('measurement.cjs'), join(bin, 'measurement.cjs'));
  vi.stubEnv('FIXTURE_NODE_MODULES', fileURLToPath(new URL('../../node_modules', import.meta.url)));
  await copyFile(fixture('claude-turn.jsonl'), join(bin, 'turn'));
  vi.stubEnv('PATH', bin + ':' + process.env.PATH);
  vi.stubEnv('BENCHMARK_STORE', join(store,'..'));
  await writeFile(join(bin,'participant-module'),fileURLToPath(new URL('./rehearsal-product.mjs',import.meta.url)));
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'local-fixture-token');
  return bin;
}

export async function json(path: string) { return JSON.parse(await readFile(path, 'utf8')); }
