import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { initializeTrajectory, capture, checkout } from './isolation/trajectory.ts';
import { develop, ContainerStopError } from './operator/session.ts';
import { score } from './evaluation/score.ts';
import { measurementPins, pendingMeasurements } from './evaluation/participant.ts';
import { nodeImage, root, workload } from './process.ts';
import { buildKatatayImage } from './operator/katatay-image.ts';
import { developKatatay, setupKatatay } from './operator/katatay.ts';

import { buildDevelopmentImage, evaluate, loadEngineeringInstructions, newReport, provenance, save, type Workflow } from './run-evidence.ts';
import { readReleases, validateSuite } from './evaluation/workload.ts';
import { startSequence, resumeSequence } from './sequence.ts';

export async function evidenceRoot() {
  const dir = resolve(process.env.FAREWELL_STORE ?? join(homedir(), '.local/share/katatay-benchmark'));
  const repository = await realpath(root);
  let ancestor = dir;
  while (!(await realpath(ancestor).catch(() => null))) ancestor = dirname(ancestor);
  const canonical = resolve(await realpath(ancestor), '.' + sep + dir.slice(ancestor.length));
  if (canonical === repository || canonical.startsWith(repository + sep)) throw new Error('Evidence must be outside the benchmark checkout');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return realpath(dir);
}

export async function launch(store: string, credential = process.env.CLAUDE_CODE_OAUTH_TOKEN, workflow: Workflow = 'vanilla') {
  const runId = randomUUID();
  const stepId = randomUUID();
  const trajectoryId = randomUUID();
  const dir = join(store, 'runs', runId);
  const remote = join(store, 'trajectories', trajectoryId + '.git');
  await mkdir(dirname(remote), { recursive: true, mode: 0o700 });
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const scratch = await realpath(await mkdtemp(join(dir, 'work-')));
  const result = await newReport(runId, stepId, trajectoryId, workflow, remote, Boolean(credential));
  function recordError(error: unknown) {
    const message = String(error);
    result.errors.push(credential ? message.replaceAll(credential, '[redacted]') : message);
  }

  const file = join(dir, 'result.json');
  await save(file, result);
  console.log('Run evidence:', file);
  try {
    result.release = (await readReleases(1))[0];
    result.previousCases = result.release.suite.cases.filter(c => c.seed).map(({id, version, digest}) => ({id, version, digest}));
    const prompts = { task: result.release.task, improvement: (await readFile(join(workload, 'improve.txt'), 'utf8')).trimEnd() };
    result.startingSha = await initializeTrajectory(remote, scratch);
    const baselineStart = performance.now();
    result.baseline = await score(remote, result.startingSha, true, result.release.suite);
    result.evaluatorMs = Math.round(performance.now() - baselineStart);
    if (result.baseline.some(s => s.status !== 'passed')) throw new Error('Seed greeting evaluation failed');
    const tree = await checkout(remote, join(scratch, 'checkout'), result.startingSha);
    if (credential) {
      result.developmentImage = await buildDevelopmentImage();
    }
    let started = performance.now();
    try {
      if (workflow === 'prompt-guardrails') result.engineeringInstructions = await loadEngineeringInstructions();
      if (!credential) result.completion = 'missing_credential';
      else if (result.katatay) {
        result.developmentImage = await buildKatatayImage(join(scratch, 'image'));
        const target = join(scratch, 'target.git');
        result.katatay.baseline = await setupKatatay(tree, result.startingSha, stepId, result.developmentImage, remote, target);
        // Start the delivery clock with the prepared workspace and image, as in the other arms.
        started = performance.now();
        result.session = await developKatatay(tree, result.katatay.baseline, target, join(dir, 'operator'),
          result.developmentImage, credential, result.katatay, prompts);
        result.completion = result.session.status;
      } else {
        result.session = await develop(tree.files, credential, result.developmentImage!, result.engineeringInstructions?.text, prompts);
        result.completion = result.session.status;
      }
    } catch (error) {
      result.completion = 'infrastructure_error';
      if (error instanceof ContainerStopError) throw error;
      recordError(error);
    }
    if (result.katatay) {
      const native = result.katatay;
      let base = native.baseline;
      if (base === null) {
        base = await tree.command(['rev-parse', 'HEAD']);
      }
      if (result.completion === 'completed' && native.indexTree && native.recorded) {
        const ref = 'refs/heads/' + native.branch;
        try {
          result.snapshot = await capture(tree, base, stepId, credential, { ref, tree: native.indexTree });
          native.ref = ref;
        } catch (error) {
          recordError(error);
          result.completion = 'incomplete';
        }
      }
      if (!native.ref) {
        if (result.completion === 'completed') {
          result.completion = 'incomplete';
          native.failure = 'Missing native record or staged tree';
        }
        const ref = 'refs/heads/diagnostic/' + stepId;
        result.snapshot = await capture(tree, base, stepId, credential, { ref });
        native.ref = ref;
      }
    } else result.snapshot = await capture(tree, result.startingSha, stepId, credential);
    result.deliveryMs = Math.round(performance.now() - started);
    await save(file, result);
    await evaluate(result, file);
  } catch (error) {
    recordError(error);
    if (result.startingSha && !result.snapshot.sha) result.recoveryWorkspace = scratch;
  } finally {
    await save(file, result);
    if (!result.recoveryWorkspace) await rm(scratch, { recursive: true, force: true });
  }
  return result;
}

export async function replay(store: string, id: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new Error('Invalid run ID');
  const dir = join(store, 'runs', id);
  const original = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'));
  if (original.runId !== id || !original.snapshot.sha) throw new Error('Run has no captured revision');
  if (!original.release || !original.startingSha) throw new Error('Run has no frozen release or starting revision');
  validateSuite(original.release.suite);
  const file = join(dir, 'replay-' + randomUUID() + '.json');
  const record = { ...original, submittedSha: original.snapshot.sha, startingSha: original.startingSha ?? null,
    developmentBenchmark: original.benchmark, benchmark: await provenance(), measurementPins: { nodeImage, ...measurementPins },
    evaluatorMs: 0, evaluation: null, participant: pendingMeasurements() };
  const evaluation = await evaluate(record, file);
  console.log('Replay evidence:', file);
  return { ...evaluation, participant: record.participant };
}

export async function main(args: string[]) {
  const { values } = parseArgs({ args, options: {
    workflow: { type: 'string' }, workload: { type: 'string' }, replay: { type: 'string' },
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
  if ((values.workflow !== 'vanilla' && values.workflow !== 'prompt-guardrails' && values.workflow !== 'katatay') || (values.workload !== 'farewell' && values.workload !== 'orders') || values.compare !== undefined || values.replay !== undefined ||
    values.resume !== undefined || (values.steps !== undefined && !/^[1-9]\d*$/.test(values.steps))) {
    throw new Error('Use --workflow <vanilla|prompt-guardrails|katatay> --workload <farewell|orders> [--steps N], --resume <trajectory-id>, --replay <run-id>, or --compare <id1,id2,id3>');
  }
  if (values.steps || values.workload === 'orders') return startSequence(await evidenceRoot(), values.workflow, values.steps ? Number(values.steps) : undefined, values.workload);
  const result = await launch(await evidenceRoot(), undefined, values.workflow);
  console.log(result.completion, result.snapshot, result.evaluation?.active, [...result.errors, ...result.participant.infrastructureErrors]);
  return result.errors.length || result.participant.infrastructureErrors.length ||
    result.evaluation?.status !== 'scored' || result.completion !== 'completed' ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }).catch(error => {
    console.error(String(error)); process.exitCode = 1;
  });
}
