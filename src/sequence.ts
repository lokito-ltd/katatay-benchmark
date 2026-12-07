import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { score } from './evaluation/score.ts';
import { model, claudeVersion } from './operator/session.ts';
import { katatayPin } from './operator/katatay-image.ts';
import { measurementPins, pendingMeasurements } from './evaluation/participant.ts';
import type { Observation } from './evaluation/scenarios.ts';
import { initializeTrajectory } from './isolation/trajectory.ts';
import { checked, workload, workloadDir, nodeImage, type Workload } from './process.ts';
import { evaluate, provenance, loadEngineeringInstructions, save, type Workflow } from './run-evidence.ts';
import { deliver, readOptional, type Schedule } from './sequence-attempt.ts';
import { readReleases, validateSuite } from './evaluation/workload.ts';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
interface Step { id: string; attempts: string[] }
export interface Trajectory {
  trajectoryId: string; workflow: Workflow; schedule: Schedule; scheduleDigest: string;
  seed: string; steps: Step[];
}

type Attempt = Awaited<ReturnType<typeof deliver>>;
type Scorecard = Attempt & { evaluationId: string };
const digest = (schedule: Schedule) => createHash('sha256').update(JSON.stringify(schedule)).digest('hex');

export function experimentDigest(schedule: Schedule) {
  return createHash('sha256').update(JSON.stringify([schedule.workload, schedule.model, schedule.experiment,
    schedule.releases, schedule.improvement])).digest('hex');
}

export async function startSequence(store: string, workflow: Workflow, count: number | undefined, name: Workload = 'farewell') {
  const dirName = name === 'farewell' ? workload : workloadDir(name);
  const releases = await readReleases(count, dirName);
  const trajectoryId = randomUUID();
  const dir = join(store, 'trajectories', trajectoryId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const [improvement, seed] = await Promise.all(['improve.txt', 'seed.sha'].map(async file =>
    (await readFile(join(file === 'seed.sha' ? dirName : workload, file), 'utf8')).trimEnd()));
  const schedule: Schedule = {
    releases, model, workload: name,
    improvement, engineeringInstructions: workflow === 'prompt-guardrails' ? await loadEngineeringInstructions() : null,
  };
  schedule.experiment = { seed, pins: { nodeImage, claudeVersion, katatayPin, ...measurementPins },
    sourceDigest: (await provenance()).sourceDigest, scoring: 'scenario-version-v1' };
  schedule.experimentDigest = experimentDigest(schedule);
  const state: Trajectory = { trajectoryId, workflow, schedule, scheduleDigest: digest(schedule), seed,
    steps: schedule.releases.map(() => ({ id: randomUUID(), attempts: [randomUUID()] })) };
  await save(join(dir, 'trajectory.json'), state);
  console.log('Trajectory:', trajectoryId, join(dir, 'trajectory.json'));
  return resumeSequence(store, trajectoryId);
}

async function ensureRemote(dir: string, remote: string, seed: string, name: Workload = 'farewell') {
  try { await readFile(join(remote, 'HEAD')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const scratch = await mkdtemp(join(dir, 'init-'));
    try {
      const staged = join(scratch, 'remote.git');
      if (await initializeTrajectory(staged, scratch, name === 'farewell' ? workload : workloadDir(name)) !== seed) throw new Error('Trajectory seed changed');
      await rename(staged, remote);
    } finally { await rm(scratch, { recursive: true, force: true }); }
  }
  await checked('git', ['--git-dir', remote, 'cat-file', '-e', seed + '^{commit}']);
}

function measured(report: Scorecard) {
  return report.evaluation?.status === 'scored' && !report.participant.infrastructureErrors.length;
}

async function scoreAttempt(store: string, a: Attempt, prior: Observation[] | undefined, schedule: Schedule, previousStart: string) {
  const dir = join(store, 'runs', a.runId);
  const file = join(dir, 'result.json');
  const previous = await readOptional<Scorecard>(file);
  if (previous) {
    if (previous.runId !== a.runId || previous.trajectoryId !== a.trajectoryId || previous.snapshot.sha !== a.snapshot.sha ||
        previous.stepId !== a.stepId || previous.scheduleDigest !== a.scheduleDigest || previous.startingSha !== a.startingSha ||
        JSON.stringify(previous.release) !== JSON.stringify(a.release)) {
      throw new Error('Scorecard identity differs from the captured attempt');
    }
    if (measured(previous) || !a.snapshot.sha) return previous;
  }
  const seedOnly = a.step === 1;
  const previousSuite = schedule.releases[Math.max(0, a.step - 2)].suite;
  const previousCases = previousSuite.cases.filter(c => !seedOnly || c.seed).map(({id, version, digest}) => ({id, version, digest}));
  let baseline = prior;
  if (!baseline || baseline.some(item => item.status === 'unavailable')) {
    const previousOrders = schedule.releases[Math.max(0, a.step - 2)].orders;
    baseline = previousOrders ? await score(a.remote, a.startingSha!, seedOnly, previousSuite, previousOrders, previousStart)
      : await score(a.remote, a.startingSha!, seedOnly, previousSuite);
  }
  const evaluationId = randomUUID();
  const report: Scorecard = { ...a, evaluationId, baseline, previousCases, participant: pendingMeasurements() };
  if (a.snapshot.sha) {
    const evidence = join(dir, 'evaluation-' + evaluationId + '.json');
    await evaluate(report, evidence);
  }
  await save(file, report);
  console.log('Step', a.step, 'attempt', a.attempt, a.completion, a.snapshot.sha, 'scorecard:', file);
  return report;
}

async function drive(store: string, dir: string, state: Trajectory) {
  const { trajectoryId, scheduleDigest, workflow, schedule } = state;
  const remote = join(store, 'trajectories', trajectoryId + '.git');
  const credential = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  await ensureRemote(dir, remote, state.seed, schedule.workload);
  let startingSha = state.seed;
  let previousStart = startingSha;
  let baseline: Observation[] | undefined;
  let exitCode = 0;
  for (const [index, step] of state.steps.entries()) {
    for (const [attemptIndex, runId] of step.attempts.entries()) {
      const attempt = await deliver(store, { trajectoryId, workflow, step: index + 1, stepId: step.id, runId,
        attempt: attemptIndex + 1, startingSha, scheduleDigest }, schedule, credential);
      const needsRetry = attempt.completion === 'infrastructure_error' && attemptIndex === 0;
      const report = await scoreAttempt(store, attempt, baseline, schedule, previousStart);
      if (!measured(report)) exitCode = 1;
      if (needsRetry) {
        if (step.attempts.length === 1) {
          step.attempts.push(randomUUID());
          await save(join(dir, 'trajectory.json'), state);
        }
        continue;
      }
      if (!report.snapshot.sha) throw new Error('Trajectory blocked: no captured revision for ' + runId);
      if (report.completion !== 'completed') exitCode = 1;
      previousStart = startingSha;
      startingSha = report.snapshot.sha;
      baseline = report.evaluation!.scenarios;
      break;
    }
  }
  return exitCode;
}

export async function resumeSequence(store: string, trajectoryId: string) {
  if (!uuid.test(trajectoryId)) throw new Error('Invalid trajectory ID');
  const dir = join(store, 'trajectories', trajectoryId);
  // SQLite releases its OS writer lock even if the orchestrator is killed.
  const lock = new DatabaseSync(join(dir, 'writer.sqlite'));
  try {
    lock.exec('BEGIN EXCLUSIVE');
    const state: Trajectory = JSON.parse(await readFile(join(dir, 'trajectory.json'), 'utf8'));
    const ids = state.steps.flatMap(step => [step.id, ...step.attempts]);
    if (state.schedule.experiment && (state.schedule.experiment.seed !== state.seed ||
        state.schedule.experimentDigest !== experimentDigest(state.schedule))) throw new Error('Trajectory identity or schedule mismatch');
    if (state.trajectoryId !== trajectoryId || state.scheduleDigest !== digest(state.schedule) ||
        !state.steps.length || state.steps.length !== state.schedule.releases.length ||
        state.steps.some(step => step.attempts.length < 1 || step.attempts.length > 2) ||
        ids.some(id => !uuid.test(id)) || new Set(ids).size !== ids.length) throw new Error('Trajectory identity or schedule mismatch');
    for (const release of state.schedule.releases) validateSuite(release.suite);
    return await drive(store, dir, state);
  } finally { lock.close(); }
}
