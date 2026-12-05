import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { checkout } from '../isolation/trajectory.ts';
import { nodeImage, root, run } from '../process.ts';
import { scenarios, type Observation } from './scenarios.ts';

export async function callProduct(files: string, scenario: typeof scenarios[number]) {
  return run('docker', ['run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--user', 'node', '--workdir', '/product',
    '--mount', `type=bind,src=${files},dst=/product,readonly`,
    '--mount', `type=bind,src=${join(root, 'src/evaluation/caller.mjs')},dst=/caller.mjs,readonly`,
    nodeImage, 'node', '/caller.mjs', scenario.fn, JSON.stringify(scenario.args)]);
}

export async function score(remote: string, revision: string, seedOnly: boolean): Promise<Observation[]> {
  const scratch = await realpath(await mkdtemp(join(dirname(remote), 'eval-')));
  const cases = scenarios.filter(s => !seedOnly || s.fn === 'greeting');
  try {
    const { files } = await checkout(remote, scratch, revision);
    const result = await run(process.execPath, [join(root, 'node_modules/vitest/vitest.mjs'), 'run',
      '--config', join(root, 'workloads/farewell/evaluator.config.ts')], root, {
      PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
      DOCKER_HOST: process.env.DOCKER_HOST, DOCKER_CONTEXT: process.env.DOCKER_CONTEXT,
      FAREWELL_FILES: files, FAREWELL_EVIDENCE: scratch, FAREWELL_SEED: String(seedOnly),
    });
    const observations: Observation[] = [];
    for (const scenario of cases) {
      try {
        observations.push(JSON.parse(await readFile(join(scratch, scenario.id + '.json'), 'utf8')));
      } catch {
        observations.push({ id: scenario.id, version: scenario.version, status: 'unavailable',
          reason: 'Trusted Vitest evaluator produced no observation (exit ' + result.code + ')' });
      }
    }
    return observations;
  } catch (error) {
    return cases.map(({ id, version }) => ({ id, version, status: 'unavailable', reason: String(error) }));
  } finally { await rm(scratch, { recursive: true, force: true }); }
}
