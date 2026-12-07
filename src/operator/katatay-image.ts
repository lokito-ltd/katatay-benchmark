import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { checked, root, workload } from '../process.ts';

export const katatayPin = {
  version: '0.3.0', sha256: '5aa226b6975d09f491fb018a75241e86ec68168ca73bb5b5f2d75d83d38a6622',
};

export interface BuildInputs {
  development: Record<string,string>;
  native: Record<string,string>;
}

export async function freezeBuildInputs(): Promise<BuildInputs> {
  const development: Record<string,string> = {Dockerfile: await readFile(join(workload,'Dockerfile'),'utf8')};
  const native: Record<string,string> = {};
  for (const filename of ['package.json','package-lock.json']) {
    development['seed/'+filename] = await readFile(join(workload,'seed',filename),'utf8');
    native[filename] = await readFile(join(root,filename),'utf8');
  }
  for (const folder of ['seed','katatay']) {
    async function collect(relative: string) {
      const entries = await readdir(join(workload,relative),{withFileTypes:true});
      for (const entry of entries.sort((a,b) => a.name.localeCompare(b.name,'en'))) {
        if (entry.name === 'node_modules') continue;
        const name = relative + '/' + entry.name;
        if (entry.isDirectory()) await collect(name);
        else if (entry.isFile()) native[name] = await readFile(join(workload,name),'utf8');
        else throw new Error('Unexpected participant image input: ' + name);
      }
    }
    await collect(folder);
  }
  if (!native['katatay/Dockerfile'].includes('ADD --checksum=sha256:' + katatayPin.sha256 + ' ')) {
    throw new Error('Participant image release digest differs from the run pin');
  }
  return {development, native};
}

async function materialize(dir: string, files: Record<string,string>) {
  for (const [name, source] of Object.entries(files)) {
    const path = join(dir,name);
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,source);
  }
}

export async function buildParticipantImage(dir: string, inputs: BuildInputs, native: boolean) {
  const development = join(dir,'development');
  await materialize(development,inputs.development);
  const base = await checked('docker',['build','-q',development]);
  if (!native) return base;
  const context = join(dir,'native');
  await materialize(context,inputs.native);
  return checked('docker',['build','-q','--build-arg','BASE_IMAGE='+base,'-f',join(context,'katatay/Dockerfile'),context]);
}
