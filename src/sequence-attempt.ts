import { mkdir, readFile, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { checkout, stageSubmission, workspace } from './isolation/trajectory.ts';
import { develop, model, type DeliveryOptions, type Interaction, type Purpose, type readTurn } from './operator/session.ts';
import { developKatatay, setupKatatay } from './operator/katatay.ts';
import { buildParticipantImage, type BuildInputs } from './operator/katatay-image.ts';
import { checked, run } from './process.ts';
import { newReport, save, type Report, type Workflow } from './run-evidence.ts';
import type { Release } from './evaluation/workload.ts';

export interface Schedule {
  workload: 'orders';
  model: string;
  experimentDigest?: string;
  experiment?: { seed: string; pins: Record<string, unknown>; sourceDigest: string; scoring: string; clarification: string; workflows: string };
  buildInputs: BuildInputs;
  releases: Release[];
  improvement: string;
  engineeringInstructions: Report['engineeringInstructions'];
}

interface Dispatch {
  purpose: Purpose;
  session: string;
  prompt: string;
  result: ReturnType<typeof readTurn> | null;
}

interface Attempt extends Report {
  step: number;
  attempt: number;
  scheduleDigest: string;
  release: Release;
  stage: 'ready' | 'developing' | 'delivered' | 'publishing' | 'published' | 'uncaptured';
  ref: string;
  intended: { status: string; sha: string } | null;
  startedAt: number | null;
  dispatches: Dispatch[];
  interactions: Interaction[];
  terminationReason: string | null;
}

export interface Identity {
  trajectoryId: string; workflow: Workflow; step: number; stepId: string;
  attempt: number; runId: string; startingSha: string; scheduleDigest: string;
}

const successRef = (id: string) => 'refs/heads/run-' + id;
const diagnosticRef = (id: string) => 'refs/heads/diagnostic/' + id;

export async function readOptional<T>(path: string): Promise<T | null> {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}

async function loadAttempt(file: string, identity: Identity, remote: string, release: Release, schedule: Schedule, credential?: string): Promise<Attempt> {
  const existing = await readOptional<Attempt>(file);
  if (existing) {
    for (const key of Object.keys(identity) as (keyof Identity)[]) {
      if (existing[key] !== identity[key]) throw new Error('Attempt identity mismatch: ' + key);
    }
    if (existing.pins.model !== schedule.model || existing.remote !== remote || JSON.stringify(existing.release) !== JSON.stringify(release)) {
      throw new Error('Attempt remote or scenario manifest mismatch');
    }
    return existing;
  }
  const report = await newReport(identity.runId, identity.runId, identity.trajectoryId, identity.workflow, remote, Boolean(credential));
  if (schedule.model !== model) throw new Error('Invalid frozen model');
  const attempt: Attempt = { ...report, ...identity, release, stage: 'ready', ref: successRef(identity.runId),
    intended: null, startedAt: null, dispatches: [], interactions: [], terminationReason: null };
  await save(file, attempt);
  return attempt;
}

async function stopInterruptedContainer(name: string) {
  const result = await run('docker', ['rm', '--force', '--volumes', name]);
  if (result.code && !/No such container:/i.test(result.stderr)) {
    throw new Error('Cannot confirm previous participant stopped: ' + result.stderr.trim());
  }
}

async function developAttempt(a: Attempt, dir: string, inputs: BuildInputs, credential: string, options: DeliveryOptions) {
  const tree = await checkout(a.remote, join(dir, 'checkout'), a.startingSha!);
  a.developmentImage = await buildParticipantImage(join(dir,'image'), inputs, Boolean(a.katatay));
  if (!a.katatay) {
    return develop(tree.files, credential, a.developmentImage, a.engineeringInstructions?.text, options);
  }

  const target = join(dir, 'target.git');
  const main = await checked('git', ['--git-dir', a.remote, 'rev-parse', 'main']);
  if (a.step === 1 && main === a.startingSha) {
    a.katatay.baseline = await setupKatatay(tree, main, a.runId, a.developmentImage, a.remote, target);
  } else {
    // A replacement for step one reuses the installed governance. Step two always
    // presents the exact selected predecessor as main, including a diagnostic tree.
    const baseline = a.step === 1 ? main : a.startingSha!;
    await tree.command(['checkout', '--detach', baseline]);
    await checked('git', ['init', '--bare', '--initial-branch=main', target]);
    await checked('git', ['--git-dir', target, 'fetch', '--no-tags', a.remote, baseline + ':refs/heads/main']);
    a.katatay.baseline = baseline;
  }
  return developKatatay(tree, a.katatay.baseline, target, join(dir, 'operator'), a.developmentImage, credential, a.katatay, options);
}

async function refSha(remote: string, ref: string) {
  const refs = await checked('git', ['--git-dir', remote, 'for-each-ref', '--format=%(refname) %(objectname)', ref]);
  return refs.split('\n').find(line => line.startsWith(ref + ' '))?.split(' ')[1];
}

function elapsed(a: Attempt) {
  return Date.now() - a.startedAt!;
}

// attempt.json is the delivery journal. Every transition that could otherwise
// repeat a participant action or publish different evidence is persisted first.
export async function deliver(store: string, identity: Identity, schedule: Schedule, credential?: string) {
  const dir = join(store, 'runs', identity.runId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'attempt.json');
  const remote = join(store, 'trajectories', identity.trajectoryId + '.git');
  const release = schedule.releases[identity.step - 1];
  const a = await loadAttempt(file, identity, remote, release, schedule, credential);
  const tree = workspace(join(dir, 'checkout'));
  const name = a.workload + '-' + identity.runId;
  const persist = () => save(file, a);
  const normal = await refSha(remote, successRef(a.runId));
  const diagnostic = await refSha(remote, diagnosticRef(a.runId));
  const expectedRef = a.completion === 'completed' ? successRef(a.runId) : diagnosticRef(a.runId);
  const published = expectedRef === successRef(a.runId) ? normal : diagnostic;
  if (normal || diagnostic || a.intended || a.stage === 'publishing' || a.stage === 'published') {
    if (!['publishing', 'published'].includes(a.stage) || a.ref !== expectedRef || !a.intended || (normal && diagnostic) ||
        ((normal || diagnostic) && published !== a.intended.sha) ||
        (a.stage === 'published' && (!published || published !== a.snapshot.sha))) {
      throw new Error('Attempt publication conflicts with its recorded identity or revision: ' + a.runId);
    }
  }

  if (a.stage === 'developing') {
    await stopInterruptedContainer(name);
    if (a.katatay) await rmdir(join(tree.files, '.git')).catch(error => { if (error.code !== 'ENOENT') throw error; });
    a.completion = 'infrastructure_error';
    a.terminationReason = 'Orchestrator stopped before delivery was checkpointed';
    a.stage = 'delivered';
    await persist();
  } else if (a.stage === 'ready') {
    if (!credential) throw new Error('Development needs CLAUDE_CODE_OAUTH_TOKEN. Resume trajectory ' + a.trajectoryId);
    a.engineeringInstructions = a.workflow === 'prompt-guardrails' ? schedule.engineeringInstructions : null;
    a.credentialAvailable = true;
    a.startedAt = Date.now();
    a.stage = 'developing';
    await persist();
    const onTurn: NonNullable<DeliveryOptions['onTurn']> = async (session, prompt, purpose, result) => {
      if (result) a.dispatches.at(-1)!.result = result;
      else {
        a.dispatches.push({ session, prompt, purpose, result: null });
        a.interactions.push({ session, sender:'operator', kind:purpose, content:prompt, turn:a.dispatches.length });
      }
      await persist();
    };
    try {
      a.session = await developAttempt(a, dir, schedule.buildInputs, credential, { model: a.pins.model, container: name, task: release.task, improvement: schedule.improvement, onTurn,
        onEvent: async event => { a.interactions.push(event); await persist(); } });
      a.completion = a.session.status;
      if (a.completion !== 'completed') a.terminationReason = a.katatay?.failure ?? 'Participant returned ' + a.completion;
    } catch (error) {
      // Even a failed docker run may have created its named container.
      await stopInterruptedContainer(name);
      if (a.katatay) await rmdir(join(tree.files, '.git')).catch(error => { if (error.code !== 'ENOENT') throw error; });
      a.completion = 'infrastructure_error';
      a.terminationReason = String(error).replaceAll(credential, '[redacted]');
    }
    a.stage = 'delivered';
    await persist();
  }

  if (a.stage === 'delivered') {
    if (!credential) throw new Error('Recovering unpublished product files needs the development credential for the submission scan');
    const base = a.katatay?.baseline ?? await tree.command(['rev-parse', 'HEAD']).catch(() => null);
    try {
      if (!base) throw new Error('No recoverable checkout');
      if (a.katatay && a.completion === 'completed') {
        try {
          if (!a.katatay.recorded || !a.katatay.indexTree) throw new Error('Missing native recording evidence');
          a.intended = await stageSubmission(tree, base, a.runId, credential, a.katatay.indexTree, true);
        } catch (error) {
          a.completion = 'incomplete';
          a.terminationReason = String(error);
        }
      }
      a.intended ??= await stageSubmission(tree, base, a.runId, credential, undefined, Boolean(a.katatay));
      a.ref = a.completion === 'completed' ? successRef(a.runId) : diagnosticRef(a.runId);
      a.stage = 'publishing';
    } catch (error) {
      a.errors.push(String(error).replaceAll(credential, '[redacted]'));
      a.recoveryWorkspace = dir;
      a.stage = 'uncaptured';
    }
    a.deliveryMs = elapsed(a);
    await persist();
  }

  if (a.stage === 'publishing') {
    const snapshot = a.intended!;
    if (!published) {
      // An empty lease creates the ref only if absent. Recovery accepts exactly
      // the SHA written before the push, even after a crash before the next save.
      await tree.command(['push', '--force-with-lease=' + a.ref + ':', 'origin', snapshot.sha + ':' + a.ref]);
    }
    if (await refSha(remote, a.ref) !== snapshot.sha) throw new Error('Published revision mismatch');
    a.snapshot = snapshot;
    if (a.katatay) a.katatay.ref = a.ref;
    a.stage = 'published';
    if (!published) a.deliveryMs = elapsed(a);
    await persist();
  }
  if (a.stage === 'published') {
    for (const temporary of ['checkout', 'target.git', 'image']) {
      await rm(join(dir, temporary), { recursive: true, force: true });
    }
  }
  return a;
}
