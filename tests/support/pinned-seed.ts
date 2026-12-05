import { execFileSync } from 'node:child_process';
import { copyFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Stryker prepends a type-check directive even to TypeScript data outside its mutation
// targets. These two files are inputs to the seed commit's byte-for-byte identity.
export default async function preparePinnedSeed() {
  const sandbox = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
  const checkout = await realpath(execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: sandbox, encoding: 'utf8',
  }).trim());
  if (sandbox === checkout) return;
  if (!sandbox.startsWith(resolve(checkout, '.stryker-tmp') + '/')) throw new Error('Unexpected Stryker sandbox');
  for (const name of ['greeting.ts', 'greeting.test.ts']) {
    const file = join('workloads/farewell/seed/src', name);
    await copyFile(join(checkout, file), join(sandbox, file));
  }
}
