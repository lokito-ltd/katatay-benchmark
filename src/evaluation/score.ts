import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { checkout } from '../isolation/trajectory.ts';
import { dependencyImage, InvalidSubmission } from './dependencies.ts';
import { root, run } from '../process.ts';
import { readReleases, validateSuite, type Suite } from './workload.ts';
import type { Observation } from './scenarios.ts';

export async function score(remote: string, revision: string, seedOnly: boolean, frozen?: Suite): Promise<Observation[]> {
  let suite = frozen;
  if (!suite) suite = (await readReleases(1))[0].suite;
  validateSuite(suite);
  const cases = suite.cases.filter(c => !seedOnly || c.seed);
  if (!cases.length) return [];
  const scratch = await realpath(await mkdtemp(join(dirname(remote), 'eval-')));
  const evaluator = join(scratch, 'evaluator');
  try {
    const { files } = await checkout(remote, scratch, revision);
    const image = await dependencyImage(files, join(scratch,'dependencies'));
    const sources = { ...suite.files };
    const registrations = ["import { register } from './src/evaluation/private-test.ts';"];
    for (const c of cases) {
      sources['tests/' + c.filename] = c.source;
      registrations.push(`register(${JSON.stringify(c.id)}, ${c.version}, () => import(${JSON.stringify('./tests/' + c.filename)}));`);
    }
    sources['suite.spec.ts'] = registrations.join('\n');
    sources['package.json'] = '{"type":"module"}';
    for (const [name, source] of Object.entries(sources)) {
      const path = join(evaluator, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, source);
    }
    await symlink(join(root, 'node_modules'), join(evaluator, 'node_modules'), 'dir');
    const result = await run(process.execPath, [join(root, 'node_modules/vitest/vitest.mjs'), 'run',
      '--config', 'src/evaluation/private.config.mts'], evaluator, {
      PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
      DOCKER_HOST: process.env.DOCKER_HOST, DOCKER_CONTEXT: process.env.DOCKER_CONTEXT,
      BENCH_PRODUCT_IMAGE: image, BENCH_SUBMISSION: files, BENCH_EVIDENCE: scratch,
    });
    const observations: Observation[] = [];
    for (const { id, version } of cases) {
      try { observations.push(JSON.parse(await readFile(join(scratch, id + '.json'), 'utf8'))); }
      catch { observations.push({ id, version, status: 'unavailable', reason: 'Trusted Vitest evaluator produced no observation (exit ' + result.code + ')' }); }
    }
    return observations;
  } catch (error) {
    return cases.map(({ id, version }) => ({ id, version, status: error instanceof InvalidSubmission ? 'failed' : 'unavailable', reason: String(error) }));
  } finally { await rm(scratch, { recursive: true, force: true }); }
}
