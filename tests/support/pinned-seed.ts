import { execFileSync } from 'node:child_process';
import { cp, realpath } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Stryker rewrites JS and TS even outside its mutation targets. The public seed
// is a byte-for-byte Git fixture, including the service launcher and smoke test.
export default async function preparePinnedSeed() {
  const sandbox = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
  const checkout = await realpath(execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: sandbox, encoding: 'utf8',
  }).trim());
  if (sandbox === checkout) return;
  if (!sandbox.startsWith(resolve(checkout, '.stryker-tmp') + '/')) throw new Error('Unexpected Stryker sandbox');
  const seed = 'workloads/orders/seed';
  await cp(join(checkout, seed), join(sandbox, seed), {
    recursive: true, filter: path => basename(path) !== 'node_modules',
  });
}
