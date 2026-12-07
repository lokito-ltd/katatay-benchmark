import { cp, mkdir, mkdtemp, readFile, readdir, readlink, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checked, workload } from '../process.ts';

const gitEnv: NodeJS.ProcessEnv = {
  ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Benchmark', GIT_AUTHOR_EMAIL: 'benchmark@localhost',
  GIT_COMMITTER_NAME: 'Benchmark', GIT_COMMITTER_EMAIL: 'benchmark@localhost',
};
const git = (args: string[], cwd?: string, env = gitEnv) =>
  checked('git', ['-c', 'core.hooksPath=/dev/null', ...args], cwd, env);

export async function initializeTrajectory(remote: string, scratch: string, dir = workload) {
  const seed = await mkdtemp(join(scratch, 'seed-'));
  try {
    await cp(join(dir, 'seed'), seed, { recursive: true, filter: path => !path.endsWith('/node_modules') });
    await git(['init', '--quiet', '--initial-branch=main', '--object-format=sha1'], seed);
    await git(['add', '.'], seed);
    const date = '2000-01-01T00:00:00Z';
    await git(['commit', '-qm', dir === workload || dir.endsWith('/farewell/') ? 'Greeting seed' : 'Orders seed'], seed, { ...gitEnv, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
    const sha = await git(['rev-parse', 'HEAD'], seed);
    const expected = (await readFile(join(dir, 'seed.sha'), 'utf8')).trim();
    if (sha !== expected) throw new Error(`Seed revision mismatch: ${sha}`);
    await git(['clone', '--bare', '--no-local', seed, remote]);
    return sha;
  } finally { await rm(seed, { recursive: true, force: true }); }
}

export async function checkout(remote: string, target: string, revision: string) {
  // The only directory mounted in the container is files/. Keep all Git state beside it.
  const { files, command } = workspace(target);
  const metadata = join(target, 'git');
  await mkdir(target, { recursive: true });
  await git(['clone', '--no-local', '--no-checkout', '--separate-git-dir', metadata, remote, files]);
  await rm(join(files, '.git'));
  // Preserve bytes even when the product supplies its own text conversions.
  await writeFile(join(metadata, 'info/attributes'), '* -text -filter -ident -working-tree-encoding -crlf\n');
  await command(['checkout', '--detach', revision]);
  return { files, command };
}

export function workspace(target: string) {
  const files = join(target, 'files');
  const metadata = join(target, 'git');
  const command = (args: string[]) => git(['--git-dir', metadata, '--work-tree', files, ...args], files);
  return { files, command };
}

async function checkFiles(dir: string, secret?: string) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.toLowerCase() === '.git') throw new Error('Unexpected Git metadata in the submission');
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await checkFiles(path, secret);
    else if (entry.isFile()) {
      if (secret && (await readFile(path)).includes(secret)) throw new Error('Credential found in submission');
    } else if (entry.isSymbolicLink()) {
      if (secret && (await readlink(path)).includes(secret)) throw new Error('Credential found in submission');
    } else throw new Error('Unsupported special file in submission');
  }
}

export async function stageSubmission(tree: Awaited<ReturnType<typeof checkout>>, start: string, step: string, secret?: string, expectedTree?: string, respectIgnores = false) {
  await checkFiles(tree.files, secret);
  await tree.command(respectIgnores ? ['add', '--all', '--', '.'] : ['add', '--force', '--all', '--', '.']);
  const index = await tree.command(['write-tree']);
  if (expectedTree && index !== expectedTree) throw new Error('Captured tree differs from the native recorded index');
  if (index === await tree.command(['rev-parse', start + '^{tree}'])) {
    return { status: 'unchanged', sha: start };
  }
  // Build the commit without moving HEAD. If the host stops before it persists
  // its publication intent, recovery can stage the same work from the same base.
  const sha = await tree.command(['commit-tree', index, '-p', start, '-m', `Capture ${step}`]);
  return { status: 'captured', sha };
}

export async function capture(tree: ReturnType<typeof workspace>, start: string, step: string, secret?: string, publication?: { ref: string; tree?: string }) {
  const snapshot = await stageSubmission(tree, start, step, secret, publication?.tree, Boolean(publication));
  if (snapshot.status === 'captured') await tree.command(['reset', '--soft', snapshot.sha]);
  if (publication || snapshot.status === 'captured') {
    await tree.command(['push', 'origin', snapshot.sha + ':' + (publication?.ref ?? 'refs/heads/main')]);
  }
  return snapshot;
}
