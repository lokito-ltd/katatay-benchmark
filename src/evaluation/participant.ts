import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { checkout } from '../isolation/trajectory.ts';
import { dependencyImage, evaluationEnvironment } from './dependencies.ts';
import { checked, root, run } from '../process.ts';
import { addedRanges, changedCoverage, diagnostic, mutationCounts, productSource, suiteHealth,
  type Range, type RawMeasurement } from './metrics.ts';

export const measurementPins = { vitest: '5.0.3', coverageV8: '5.0.3', stryker: '10.0.0' };
const unavailable = (reason: string) => ({ status: 'unavailable' as const, reason });
type Unavailable = ReturnType<typeof unavailable>;
export interface Measurements {
  image: string | null;
  suite: ReturnType<typeof suiteHealth> | Unavailable;
  coverage: ReturnType<typeof changedCoverage> | Unavailable;
  mutation: ReturnType<typeof mutationCounts> | Unavailable;
  raw: Partial<Record<'suite' | 'mutation', string>>;
  infrastructureErrors: string[];
}

export function pendingMeasurements(): Measurements {
  const pending = unavailable('Awaiting measurement');
  return { image: null, suite: pending, coverage: pending, mutation: pending, raw: {}, infrastructureErrors: [] };
}

export async function measureParticipant(remote: string, start: string | null, sha: string, evidence: string,
  result: Measurements, checkpoint: () => Promise<void>) {
  const env = evaluationEnvironment();
  let scratch: string | undefined;
  try {
    await mkdir(evidence, { mode: 0o700 });
    scratch = await realpath(await mkdtemp(join(dirname(evidence), 'measure-')));
    const tree = await checkout(remote, join(scratch, 'checkout'), sha);
    const ranges: Range[] = [];
    if (start) {
      const names = await tree.command(['diff', '--no-renames', '--name-only', '-z', '--diff-filter=AMT', start, sha, '--']);
      for (const file of names.split('\0').filter(productSource)) {
        const diff = await tree.command(['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv',
          '--no-renames', '--unified=0', start, sha, '--', file]);
        ranges.push(...addedRanges(file, diff));
      }
    }
    const rangesFile = join(scratch, 'ranges.json');
    await writeFile(rangesFile, JSON.stringify(ranges));
    const context = join(scratch, 'image');
    await mkdir(context);
    for (const name of ['package.json', 'package-lock.json']) await copyFile(join(root, name), join(context, name));
    for (const name of ['Dockerfile', 'run.mjs']) await copyFile(join(root, 'src/evaluation/measurement', name), join(context, name));
    const dependencies = await dependencyImage(tree.files, join(scratch,'dependencies'));
    result.image = await checked('docker', ['build', '-q', '--build-arg', 'DEPENDENCY_IMAGE=' + dependencies, context], undefined, env);

    async function stage(name: 'suite' | 'mutation') {
      const output = await run('docker', ['run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
        '--security-opt=no-new-privileges', '--user', 'node', '--env', 'HOME=/tmp', '--tmpfs', '/tmp:exec,mode=1777',
        '--mount', 'type=bind,src=' + tree.files + ',dst=/submission,readonly',
        '--mount', 'type=bind,src=' + rangesFile + ',dst=/ranges.json,readonly', result.image!, name], undefined, env);
      const path = join(evidence, name + '.json');
      await writeFile(path, JSON.stringify(output), { mode: 0o600, flag: 'wx' });
      result.raw[name] = path;
      if (output.code) throw new Error(name + ' container exited ' + output.code + ': ' + output.stderr.trim().slice(-2000));
      return JSON.parse(output.stdout) as RawMeasurement;
    }
    const raw = await stage('suite');
    result.suite = suiteHealth(raw);
    await checkpoint();
    try {
      if (!start) result.coverage = unavailable('Original run has no starting SHA');
      else if (raw.coverage) result.coverage = changedCoverage(raw.coverage, ranges);
      else if (result.suite.status === 'passed' || result.suite.status === 'failed') throw new Error('V8 produced no coverage report');
      else result.coverage = unavailable('Participant suite ' + result.suite.status);
    } catch (error) {
      result.coverage = unavailable(String(error));
      result.infrastructureErrors.push(String(error));
    }
    await checkpoint();

    if (result.suite.status !== 'passed') result.mutation = unavailable('Participant suite ' + result.suite.status);
    else if (!start) result.mutation = unavailable('Original run has no starting SHA');
    else if (!ranges.length) result.mutation = mutationCounts({ files: {} });
    else {
      const raw = await stage('mutation');
      if (raw.exitCode || !raw.mutation) throw new Error('Stryker measurement unavailable: ' + diagnostic(raw));
      result.mutation = mutationCounts(raw.mutation);
    }
  } catch (error) {
    const message = String(error);
    result.infrastructureErrors.push(message);
    for (const key of ['suite', 'coverage', 'mutation'] as const) {
      if (result[key].status === 'unavailable' && 'reason' in result[key] && result[key].reason === 'Awaiting measurement') {
        result[key] = unavailable(message);
      }
    }
  } finally {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}
