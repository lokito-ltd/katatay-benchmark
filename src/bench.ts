import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { initializeTrajectory, capture, checkout } from './isolation/trajectory.ts';
import { develop, claudeVersion, ContainerStopError, model } from './operator/session.ts';
import { score } from './evaluation/score.ts';
import { measureParticipant, measurementPins, pendingMeasurements, type Measurements } from './evaluation/participant.ts';
import { summarize, type Observation } from './evaluation/scenarios.ts';
import { checked, nodeImage, root, workload } from './process.ts';
import { buildKatatayImage, katatayPin } from './operator/katatay-image.ts';
import { developKatatay, katatayEvidence, setupKatatay } from './operator/katatay.ts';

type Workflow = 'vanilla' | 'prompt-guardrails' | 'katatay';
const instructionPath = 'workloads/farewell/engineering-instructions-v1.md';

async function loadEngineeringInstructions() {
  const text = await readFile(join(root, instructionPath), 'utf8');
  if (!text.trim()) throw new Error(`Empty engineering instructions: ${instructionPath}`);
  return { path: instructionPath, sha256: createHash('sha256').update(text).digest('hex'), text };
}

async function save(path: string, value: unknown) {
  const temporary = path + '.' + randomUUID();
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(temporary, path);
}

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

async function provenance() {
  const sha = await checked('git', ['rev-parse', 'HEAD'], root);
  // Hash the shared runner and workload. The selected engineering instructions have their own digest.
  const list = await checked('git', ['ls-files', '-co', '--exclude-standard', '-z', '--',
    'src', 'workloads/farewell', 'package.json', 'package-lock.json', `:(exclude)${instructionPath}`], root);
  const hash = createHash('sha256');
  for (const file of list.split('\0').filter(Boolean).sort()) {
    const bytes = await readFile(join(root, file));
    hash.update(file).update('\0').update(createHash('sha256').update(bytes).digest());
  }
  return { sha, sourceDigest: hash.digest('hex') };
}

interface EvaluationRecord {
  remote: string; startingSha: string | null; snapshot: { sha: string | null }; baseline: Observation[];
  evaluatorMs: number; evaluation: ReturnType<typeof summarize> | null; participant: Measurements;
}

async function evaluate(record: EvaluationRecord, file: string) {
  const started = performance.now();
  const previous = record.evaluatorMs;
  async function checkpoint() {
    record.evaluatorMs = previous + Math.round(performance.now() - started);
    await save(file, record);
  }
  const sha = record.snapshot.sha!;
  record.evaluation = summarize(await score(record.remote, sha, false), record.baseline);
  await checkpoint();
  await measureParticipant(record.remote, record.startingSha, sha, file + '.evidence', record.participant, checkpoint);
  await checkpoint();
  return record.evaluation;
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
  const result = {
    runId, stepId, trajectoryId, workflow, workload: 'farewell', remote,
    engineeringInstructions: null as Awaited<ReturnType<typeof loadEngineeringInstructions>> | null,
    benchmark: await provenance(), pins: { nodeImage, claudeVersion, model, ...measurementPins, ...(workflow === 'katatay' ? { katatay: katatayPin } : {}) },
    katatay: workflow === 'katatay' ? katatayEvidence(stepId) : null,
    credentialAvailable: Boolean(credential), startingSha: null as string | null,
    developmentImage: null as string | null, baseline: [] as Observation[],
    session: null as Awaited<ReturnType<typeof develop>> | null,
    completion: 'not_started', snapshot: { status: 'unavailable', sha: null as string | null },
    evaluation: null as ReturnType<typeof summarize> | null, participant: pendingMeasurements(), errors: [] as string[],
    recoveryWorkspace: null as string | null, deliveryMs: null as number | null, evaluatorMs: 0,
  };
  function recordError(error: unknown) {
    const message = String(error);
    result.errors.push(credential ? message.replaceAll(credential, '[redacted]') : message);
  }

  const file = join(dir, 'result.json');
  await save(file, result);
  console.log('Run evidence:', file);
  try {
    result.startingSha = await initializeTrajectory(remote, scratch);
    const baselineStart = performance.now();
    result.baseline = await score(remote, result.startingSha, true);
    result.evaluatorMs = Math.round(performance.now() - baselineStart);
    if (result.baseline.some(s => s.status !== 'passed')) throw new Error('Seed greeting evaluation failed');
    const tree = await checkout(remote, join(scratch, 'checkout'), result.startingSha);
    if (credential) {
      const tag = 'katatay-farewell:' + claudeVersion;
      await checked('docker', ['build', '-q', '-t', tag, workload]);
      result.developmentImage = await checked('docker', ['image', 'inspect', '--format', '{{.Id}}', tag]);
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
          result.developmentImage, credential, result.katatay);
        result.completion = result.session.status;
      } else {
        result.session = await develop(tree.files, credential, result.developmentImage!, result.engineeringInstructions?.text);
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
  } });
  if (values.replay && Object.keys(values).length === 1) {
    const replayed = await replay(await evidenceRoot(), values.replay);
    return replayed.status === 'scored' && !replayed.participant.infrastructureErrors.length ? 0 : 1;
  }
  if ((values.workflow !== 'vanilla' && values.workflow !== 'prompt-guardrails' && values.workflow !== 'katatay') || values.workload !== 'farewell' || values.replay !== undefined) {
    throw new Error('Use --workflow <vanilla|prompt-guardrails|katatay> --workload farewell or --replay <run-id>');
  }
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
