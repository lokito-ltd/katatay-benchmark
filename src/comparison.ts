import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checked } from './process.ts';
import { experimentDigest, type Trajectory } from './sequence.ts';
import { readOptional, type deliver } from './sequence-attempt.ts';
import { digest } from './evaluation/workload.ts';

type Attempt = Awaited<ReturnType<typeof deliver>>;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

async function trajectory(store: string, id: string): Promise<Trajectory> {
  if (!uuid.test(id)) throw new Error('Invalid trajectory ID');
  const state = JSON.parse(await readFile(join(store,'trajectories',id,'trajectory.json'),'utf8')) as Trajectory;
  if (id !== state.trajectoryId || !state.schedule.model || !state.schedule.experiment ||
      state.seed !== state.schedule.experiment.seed || state.schedule.experimentDigest !== experimentDigest(state.schedule) ||
      state.scheduleDigest !== digest(JSON.stringify(state.schedule)) || state.steps.length !== state.schedule.releases.length) {
    throw new Error('Invalid frozen experiment inputs for ' + id);
  }
  return state;
}

async function attemptEvidence(store: string, state: Trajectory, index: number, runId: string) {
  if (!uuid.test(runId)) throw new Error('Invalid attempt ID');
  const dir = join(store,'runs',runId);
  const report = await readOptional<Attempt>(join(dir,'result.json')) ?? await readOptional<Attempt>(join(dir,'attempt.json'));
  if (!report) return {runId, status:'missing'};
  const release = state.schedule.releases[index];
  if (report.trajectoryId !== state.trajectoryId || report.step !== index + 1 || report.runId !== runId ||
      report.stepId !== state.steps[index].id || report.workflow !== state.workflow || report.pins.model !== state.schedule.model ||
      report.scheduleDigest !== state.scheduleDigest || JSON.stringify(report.release) !== JSON.stringify(release)) {
    throw new Error('Attempt does not match the frozen trajectory: ' + runId);
  }
  let review = null;
  if (release.review && report.startingSha && report.snapshot.sha) {
    const diff = join(dir,'refactor.diff');
    const remote = join(store,'trajectories',state.trajectoryId + '.git');
    const changes = await checked('git',['--git-dir',remote,'diff','--no-ext-diff',report.startingSha,report.snapshot.sha,'--','src']);
    await writeFile(diff, changes + '\n');
    const reviewFile = join(dir,'refactor-review.json');
    const saved = await readOptional<{outcome:string; sha:string}>(reviewFile);
    if (saved && (saved.sha !== report.snapshot.sha || !['pending','fulfilled','unfulfilled'].includes(saved.outcome))) {
      throw new Error('Invalid refactor review for ' + runId);
    }
    review = {diff, reviewFile, instruction:release.review, sha:report.snapshot.sha, outcome:saved?.outcome ?? 'pending'};
  }
  const costs = report.dispatches.map(d => d.result?.reportedCostUsd);
  return {runId, status:report.completion, stage:report.stage, reason:report.terminationReason, sha:report.snapshot.sha,
    evaluation:report.evaluation, participant:report.participant, tokens:report.session?.tokens ?? null,
    dispatches:report.dispatches.map(({result}) => ({usage:result?.usage ?? null,costUsd:result?.reportedCostUsd ?? null})),
    costUsd:costs.length && costs.every(c => typeof c === 'number') ? costs.reduce<number>((a,c)=>a+c!,0) : null,
    deliveryMs:report.deliveryMs, evaluatorMs:report.evaluatorMs, review};
}

export async function compareTrajectories(store: string, ids: string[]) {
  if (ids.length !== 3) throw new Error('Comparison requires three trajectory IDs');
  const states = await Promise.all(ids.map(id => trajectory(store,id)));
  if (states.map(s => s.workflow).sort().join(',') !== 'katatay,prompt-guardrails,vanilla' ||
      new Set(states.map(s => s.schedule.experimentDigest)).size !== 1) throw new Error('Comparison requires three workflows with matching frozen inputs');
  const workflows = await Promise.all(states.map(async state => ({
    workflow:state.workflow, trajectoryId:state.trajectoryId,
    steps:await Promise.all(state.steps.map(async (step,index) => ({
      release:state.schedule.releases[index].id, attempts:await Promise.all(step.attempts.map(id => attemptEvidence(store,state,index,id))),
    }))),
  })));
  return {experimentDigest:states[0].schedule.experimentDigest, model:states[0].schedule.model, workflows};
}
