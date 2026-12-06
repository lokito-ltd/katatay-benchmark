import { chmod, copyFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDockerFixture } from './store.ts';

export async function installKatatayTransport(store: string, mode: string) {
  const bin = await installDockerFixture(store);
  const docker = join(bin, 'docker');
  await rename(docker, join(bin, 'vanilla-docker.cjs'));
  await copyFile(fileURLToPath(new URL('../fixtures/katatay-docker.cjs', import.meta.url)), docker);
  await chmod(docker, 0o700);
  await writeFile(join(bin, 'case'), mode);
  return bin;
}
