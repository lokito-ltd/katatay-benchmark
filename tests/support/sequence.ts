import { readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { main } from '../../src/bench.ts';
import type { Workflow } from '../../src/run-evidence.ts';
import { installKatatayTransport } from './katatay.ts';
import { installDockerFixture, json, tempStore } from './store.ts';

export const sequenceArgs = (workflow: Workflow) => ['--workflow', workflow, '--workload', 'orders', '--steps', '2'];

export async function sequenceStore(workflow: Workflow, mode = 'recorded') {
  const store = await realpath(await tempStore());
  const bin = workflow === 'katatay' ? await installKatatayTransport(store, mode) : await installDockerFixture(store);
  if (workflow !== 'katatay') await writeFile(join(bin, 'mode'), mode);
  return { store, bin };
}

export async function manifest(store: string) {
  const dir = join(store, 'trajectories');
  const [id] = (await readdir(dir)).filter(name => !name.endsWith('.git'));
  return json(join(dir, id, 'trajectory.json'));
}

export const reportPath = (store: string, runId: string) => join(store, 'runs', runId, 'result.json');

export async function runSequence(workflow: Workflow, mode?: string) {
  const { store, bin } = await sequenceStore(workflow, mode);
  const code = await main(sequenceArgs(workflow));
  const state = await manifest(store);
  const [first, second] = await Promise.all(state.steps.map((step: { attempts: string[] }) =>
    json(reportPath(store, step.attempts.at(-1)!))));
  return { store, bin, code, first, second, state };
}

export async function logEntries(file: string) {
  return (await readFile(file, 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line));
}

export async function firstRelease(store: string, workflow: Workflow) {
  await main(['--workflow',workflow,'--workload','orders','--steps','1']);
  const state = await manifest(store);
  return json(reportPath(store,state.steps[0].attempts.at(-1)));
}
