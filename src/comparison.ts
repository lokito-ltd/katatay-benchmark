import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { experimentDigest, type Trajectory } from './sequence.ts';
import { isModelId } from './operator/session.ts';
import { readOptional, type deliver } from './sequence-attempt.ts';
import { digest } from './evaluation/workload.ts';

type Attempt = Awaited<ReturnType<typeof deliver>>;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

async function trajectory(store: string, id: string): Promise<Trajectory> {
  if (!uuid.test(id)) throw new Error('Invalid trajectory ID');
  const state = JSON.parse(await readFile(join(store,'trajectories',id,'trajectory.json'),'utf8')) as Trajectory;
  if (state.format !== 1 || id !== state.trajectoryId || !isModelId(state.schedule.model) || !state.schedule.experiment ||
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
  const selected = state.steps[index].attempts.at(-1) === runId && report.snapshot.sha !== null;
  const costs = report.dispatches.map(d => d.result?.reportedCostUsd);
  return {runId, selected, status:report.completion, stage:report.stage, reason:report.terminationReason, sha:report.snapshot.sha,
    evaluation:report.evaluation, participant:report.participant, tokens:report.session?.tokens ?? null,
    dispatches:report.dispatches.map(({session, purpose, prompt, result}) => ({session, purpose, prompt, usage:result?.usage ?? null,
      usageStatus:result?.usageStatus ?? 'unavailable', costUsd:result?.reportedCostUsd ?? null})),
    costUsd:costs.length && costs.every(c => typeof c === 'number') ? costs.reduce<number>((a,c)=>a+c!,0) : null,
    deliveryMs:report.deliveryMs, evaluatorMs:report.evaluatorMs, startingSha:report.startingSha, interactions:report.interactions, native:report.katatay};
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
