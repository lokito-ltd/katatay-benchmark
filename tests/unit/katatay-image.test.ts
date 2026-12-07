import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import * as host from '../../src/process.ts';
import { freezeBuildInputs, katatayPin } from '../../src/operator/katatay-image.ts';
test('the native build includes the pinned archive and only public inputs',async()=>{
  const {development,native}=await freezeBuildInputs();
  expect(Object.keys(development).sort()).toEqual(['Dockerfile','seed/package-lock.json','seed/package.json']);
  expect(native['katatay/Dockerfile']).toContain('--checksum=sha256:'+katatayPin.sha256);
  expect(native).toHaveProperty(['seed/src/service.ts']);
  expect(Object.keys(native).some(p=>/steps|helpers|calibration|node_modules/.test(p))).toBe(false);
});

test('a link from the public seed to an operator file prevents freezing the image', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'image-input-'));
  try {
    const workload = join(dir, 'workload');
    await mkdir(join(workload, 'seed'), {recursive:true});
    for (const file of ['Dockerfile', 'seed/package.json', 'seed/package-lock.json']) {
      await copyFile(join(host.workload, file), join(workload, file));
    }
    const privateFile = join(dir, 'operator-only');
    await writeFile(privateFile, 'private canary');
    await symlink(privateFile, join(workload, 'seed', 'linked-input'));
    vi.spyOn(host, 'workload', 'get').mockReturnValue(workload);
    await expect(freezeBuildInputs()).rejects.toThrow('Unexpected participant image input: seed/linked-input');
  } finally {
    vi.restoreAllMocks();
    await rm(dir, {recursive:true, force:true});
  }
});
