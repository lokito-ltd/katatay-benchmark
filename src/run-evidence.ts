import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { develop, claudeVersion, model } from './operator/session.ts';
import { score } from './evaluation/score.ts';
import { measureParticipant, measurementPins, pendingMeasurements, type Measurements } from './evaluation/participant.ts';
import { summarize, type Observation, type TestIdentity } from './evaluation/scenarios.ts';
import { checked, nodeImage, root, workload, workloadDir, type Workload } from './process.ts';
import { katatayPin } from './operator/katatay-image.ts';
import { katatayEvidence } from './operator/katatay.ts';

import type { Release } from './evaluation/workload.ts';

export type Workflow = 'vanilla' | 'prompt-guardrails' | 'katatay';

const instructionPath = 'workloads/farewell/guardrails/engineering-instructions-v1.md';

export async function loadEngineeringInstructions() {
  const text = await readFile(join(root, instructionPath), 'utf8');
  if (!text.trim()) throw new Error(`Empty engineering instructions: ${instructionPath}`);
  return { path: instructionPath, sha256: createHash('sha256').update(text).digest('hex'), text };
}

export async function save(path: string, value: unknown) {
  const temporary = path + '.' + randomUUID();
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(temporary, path);
}

export async function provenance() {
  const sha = await checked('git', ['rev-parse', 'HEAD'], root);
  // Hash the shared runner and workload. The selected engineering instructions have their own digest.
  const list = await checked('git', ['ls-files', '-co', '--exclude-standard', '-z', '--',
    'src', 'workloads', 'package.json', 'package-lock.json', `:(exclude)${instructionPath}`], root);
  const hash = createHash('sha256');
  for (const file of list.split('\0').filter(Boolean).sort()) {
    let bytes: Buffer;
    try { bytes = await readFile(join(root, file)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; // A tracked file can be removed in the working tree.
      throw error;
    }
    hash.update(file).update('\0').update(createHash('sha256').update(bytes).digest());
  }
  return { sha, sourceDigest: hash.digest('hex') };
}

interface EvaluationRecord {
  release: Release | null; previousCases: TestIdentity[];
  remote: string; startingSha: string | null; snapshot: { sha: string | null }; baseline: Observation[];
  evaluatorMs: number; evaluation: ReturnType<typeof summarize> | null; participant: Measurements;
}

export async function evaluate(record: EvaluationRecord, file: string) {
  const started = performance.now();
  const previous = record.evaluatorMs;
  async function checkpoint() {
    record.evaluatorMs = previous + Math.round(performance.now() - started);
    await save(file, record);
  }
  const sha = record.snapshot.sha!;
  if (!record.release) throw new Error('Run has no frozen release');
  const suite = record.release.suite;
  const observations = record.release.orders
    ? await score(record.remote, sha, false, suite, record.release.orders, record.startingSha)
    : await score(record.remote, sha, false, suite);
  record.evaluation = summarize(observations, record.baseline, record.previousCases, suite.cases);
  await checkpoint();
  await measureParticipant(record.remote, record.startingSha, sha, file + '.evidence', record.participant, checkpoint);
  await checkpoint();
  return record.evaluation;
}

export async function newReport(runId: string, stepId: string, trajectoryId: string, workflow: Workflow, remote: string, credentialAvailable: boolean) {
  return {
    runId, stepId, trajectoryId, workflow, workload: 'farewell', remote,
    release: null as Release | null, previousCases: [] as TestIdentity[],
    engineeringInstructions: null as Awaited<ReturnType<typeof loadEngineeringInstructions>> | null,
    benchmark: await provenance(), pins: { nodeImage, claudeVersion, model, ...measurementPins, ...(workflow === 'katatay' ? { katatay: katatayPin } : {}) },
    katatay: workflow === 'katatay' ? katatayEvidence(stepId) : null,
    credentialAvailable, startingSha: null as string | null,
    developmentImage: null as string | null, baseline: [] as Observation[],
    session: null as Awaited<ReturnType<typeof develop>> | null,
    completion: 'not_started', snapshot: { status: 'unavailable', sha: null as string | null },
    evaluation: null as ReturnType<typeof summarize> | null, participant: pendingMeasurements(), errors: [] as string[],
    recoveryWorkspace: null as string | null, deliveryMs: null as number | null, evaluatorMs: 0,
  };
}

export type Report = Awaited<ReturnType<typeof newReport>>;

export async function buildDevelopmentImage(name: Workload = 'farewell') {
  const tag = 'katatay-' + name + ':' + claudeVersion;
  const context = name === 'farewell' ? workload : workloadDir(name);
  const dockerfile = name === 'farewell' ? [] : ['-f', join(workload,'Dockerfile')];
  await checked('docker', ['build', '-q', '-t', tag, ...dockerfile, context]);
  return checked('docker', ['image', 'inspect', '--format', '{{.Id}}', tag]);
}
