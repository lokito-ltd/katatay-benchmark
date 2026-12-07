import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checked, nodeImage } from '../process.ts';

export class InvalidSubmission extends Error {}

export function evaluationEnvironment() {
  const env = { ...process.env };
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  return env;
}

// Build from dependency manifests alone. npm lifecycle scripts never run in
// the networked preparation step. The submitted service runs offline.
export async function dependencyImage(files: string, context: string) {
  await mkdir(context);
  let locked = false;
  for (const name of ['package.json', 'package-lock.json', 'npm-shrinkwrap.json']) {
    const source = join(files,name);
    const stat = await lstat(source).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!stat) {
      if (name === 'package.json') throw new InvalidSubmission('Submission has no package.json for npm start');
      continue;
    }
    if (!stat.isFile()) throw new Error('Cannot prepare dependency manifest: ' + name);
    const bytes = await readFile(source);
    try { JSON.parse(bytes.toString()); }
    catch { throw new InvalidSubmission('Invalid JSON in submitted ' + name); }
    await writeFile(join(context,name),bytes);
    if (name !== 'package.json') locked = true;
  }
  const recipe = ['FROM '+nodeImage, 'WORKDIR /opt/dependencies', 'COPY *.json ./',
    'RUN npm '+(locked ? 'ci' : 'install')+' --ignore-scripts --no-audit --no-fund && mkdir -p node_modules', ''];
  await writeFile(join(context,'Dockerfile'),recipe.join('\n'));
  return checked('docker', ['build', '-q', context], undefined, evaluationEnvironment());
}
