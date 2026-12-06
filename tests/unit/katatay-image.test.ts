import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { tempStore } from '../support/store.ts';

afterEach(() => { vi.doUnmock('../../src/process.ts'); vi.resetModules(); });

test('prepares only the public build inputs and refuses a release digest that differs from the manifest', async () => {
  const root = await tempStore();
  try {
    const workload = join(root,'workload');
    await mkdir(join(workload,'seed/node_modules'),{recursive:true});
    await mkdir(join(workload,'katatay'));
    await writeFile(join(root,'package.json'),'{}');
    await writeFile(join(root,'package-lock.json'),'{}');
    await writeFile(join(workload,'seed/product'),'seed');
    await writeFile(join(workload,'private.spec.ts'),'private');
    const checked = vi.fn(async () => 'pinned-image');
    vi.doMock('../../src/process.ts', () => ({ root, workload, checked }));
    const {buildKatatayImage, katatayPin} = await import('../../src/operator/katatay-image.ts');
    const dockerfile = join(workload,'katatay/Dockerfile');
    await writeFile(dockerfile,'ADD --checksum=sha256:wrong release /tmp/package');
    await expect(buildKatatayImage(join(root,'bad'))).rejects.toThrow('release digest differs');
    expect(checked).not.toHaveBeenCalled();
    await writeFile(dockerfile,'ADD --checksum=sha256:' + katatayPin.sha256 + ' release /tmp/package');
    const context = join(root,'good');
    expect(await buildKatatayImage(context)).toBe('pinned-image');
    expect(checked).toHaveBeenCalledWith('docker',['build','-q','-f',join(context,'katatay/Dockerfile'),context]);
    expect(await readFile(join(context,'seed/product'),'utf8')).toBe('seed');
    for (const absent of ['seed/node_modules','private.spec.ts']) {
      await expect(access(join(context,absent))).rejects.toMatchObject({code:'ENOENT'});
    }
  } finally { await rm(root,{recursive:true,force:true}); }
});
