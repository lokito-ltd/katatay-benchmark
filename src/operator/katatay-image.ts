import { cp, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checked, root, workload, workloadDir, type Workload } from '../process.ts';

import { claudeVersion } from './session.ts';

export const katatayPin = {
  version: '0.3.0', sha256: '5aa226b6975d09f491fb018a75241e86ec68168ca73bb5b5f2d75d83d38a6622',
};

export async function buildKatatayImage(context: string, name: Workload = 'farewell') {
  await mkdir(context);
  for (const file of ['package.json', 'package-lock.json']) await cp(join(root, file), join(context, file));
  await cp(join(name === 'farewell' ? workload : workloadDir(name), 'seed'), join(context, 'seed'), { recursive: true, filter: path => !path.endsWith('/node_modules') });
  await cp(join(workload, 'katatay'), join(context, 'katatay'), { recursive: true });
  const dockerfile = join(context, 'katatay/Dockerfile');
  if (!(await readFile(dockerfile, 'utf8')).includes('ADD --checksum=sha256:' + katatayPin.sha256 + ' ')) {
    throw new Error('Participant image release digest differs from the run pin');
  }
  const args = name === 'orders'
    ? ['--build-arg', 'BASE_IMAGE=katatay-orders:' + claudeVersion, '--build-arg', 'SCRATCH_MODULE=src/orders.ts']
    : [];
  return checked('docker', ['build', '-q', ...args, '-f', dockerfile, context]);
}
