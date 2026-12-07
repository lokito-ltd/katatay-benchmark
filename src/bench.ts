import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { measurementPins, pendingMeasurements } from './evaluation/participant.ts';
import { nodeImage, root } from './process.ts';

import { evaluate, provenance } from './run-evidence.ts';
import { validateSuite } from './evaluation/workload.ts';
import { startSequence, resumeSequence } from './sequence.ts';

export async function evidenceRoot() {
  const dir = resolve(process.env.BENCHMARK_STORE ?? join(homedir(), '.local/share/katatay-benchmark'), 'http-orders-v1');
  const repository = await realpath(root);
  let ancestor = dir;
  while (!(await realpath(ancestor).catch(() => null))) ancestor = dirname(ancestor);
  const canonical = resolve(await realpath(ancestor), '.' + sep + dir.slice(ancestor.length));
  if (canonical === repository || canonical.startsWith(repository + sep)) throw new Error('Evidence must be outside the benchmark checkout');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return realpath(dir);
}

export async function replay(store: string, id: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new Error('Invalid run ID');
  const dir = join(store, 'runs', id);
  const original = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'));
  if (original.format !== 1 || original.runId !== id || !original.snapshot.sha) throw new Error('Run has no captured revision');
  if (!original.release || !original.startingSha) throw new Error('Run has no frozen release or starting revision');
  validateSuite(original.release.suite);
  const benchmark = await provenance();
  if (original.benchmark.sourceDigest !== benchmark.sourceDigest) throw new Error('Replay requires the frozen benchmark runner and tool lock');
  const file = join(dir, 'replay-' + randomUUID() + '.json');
  const record = { ...original, submittedSha: original.snapshot.sha, startingSha: original.startingSha ?? null,
    developmentBenchmark: original.benchmark, benchmark, measurementPins: { nodeImage, ...measurementPins },
    evaluatorMs: 0, evaluation: null, participant: pendingMeasurements() };
  const evaluation = await evaluate(record, file);
  console.log('Replay evidence:', file);
  return { ...evaluation, participant: record.participant };
}

export async function main(args: string[]) {
  const { values } = parseArgs({ args, options: {
    workflow: { type: 'string' }, workload: { type: 'string' }, model: { type: 'string' }, replay: { type: 'string' },
    compare: { type: 'string' }, steps: { type: 'string' }, resume: { type: 'string' },
  } });
  if (values.compare && Object.keys(values).length === 1) {
    const { compareTrajectories } = await import('./comparison.ts');
    console.log(JSON.stringify(await compareTrajectories(await evidenceRoot(), values.compare.split(',')), null, 2));
    return 0;
  }
  if (values.replay && Object.keys(values).length === 1) {
    const replayed = await replay(await evidenceRoot(), values.replay);
    return replayed.status === 'scored' && !replayed.participant.infrastructureErrors.length ? 0 : 1;
  }
  if (values.resume && Object.keys(values).length === 1) return resumeSequence(await evidenceRoot(), values.resume);
  if ((values.workflow !== 'vanilla' && values.workflow !== 'prompt-guardrails' && values.workflow !== 'katatay') || values.workload !== 'orders' || values.compare !== undefined || values.replay !== undefined ||
    values.resume !== undefined || (values.steps !== undefined && !/^[1-9]\d*$/.test(values.steps))) {
    throw new Error('Use --workflow <vanilla|prompt-guardrails|katatay> --workload orders [--steps N] [--model <model-id>], --resume <trajectory-id>, --replay <run-id>, or --compare <id1,id2,id3>');
  }
  return startSequence(await evidenceRoot(), values.workflow, values.steps ? Number(values.steps) : undefined, values.model);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }).catch(error => {
    console.error(String(error)); process.exitCode = 1;
  });
}
