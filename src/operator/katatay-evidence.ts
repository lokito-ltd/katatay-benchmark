import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

export interface NativeEvent {
  seq: number; event: string; branch?: string;
  payload: { baseline?: string; planSnapshot?: string; proposal?: string; treeFingerprint?: string; verification?: number };
}

export async function nativeFile(root: string, path: string) {
  const absolute = resolve(root, path);
  if (!absolute.startsWith(root + sep) || await realpath(absolute) !== absolute || !(await lstat(absolute)).isFile()) {
    throw new Error('Invalid native evidence path');
  }
  return readFile(absolute);
}

export async function eventsAt(root: string, branch: string): Promise<NativeEvent[]> {
  const dir = join('.katatay/state', branch);
  let names;
  try {
    const location = join(root, dir);
    if (await realpath(location) !== location) throw new Error('Invalid native logbook path');
    names = await readdir(location);
  }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  const events = [];
  for (const name of names.filter(n => /^\d{4}__[a-z_]+\.json$/.test(n)).sort()) {
    const entry = JSON.parse((await nativeFile(root, join(dir, name))).toString());
    if (entry.seq !== events.length + 1 || name !== String(entry.seq).padStart(4, '0') + '__' + entry.event + '.json' ||
        (!events.length && entry.branch !== branch)) throw new Error('Unexpected native logbook');
    // The tracked logbook holds the full record. Only identifiers used by the operator belong in the scorecard.
    const { baseline, planSnapshot, proposal, treeFingerprint, verification } = entry.payload;
    events.push({ seq: entry.seq, event: entry.event, branch: entry.branch,
      payload: { baseline, planSnapshot, proposal, treeFingerprint, verification } });
  }
  return events;
}

export interface Approval {
  sessionId: string; toolUseId: string; requestId: string; path: string; sha256: string; after: number;
  sequence?: number; snapshot?: string; retainedSnapshot?: string;
}

export async function captureDecision(dir: string, sessionId: string, toolUseId: string, requestId: string, bytes: Buffer, after: number): Promise<Approval> {
  if (!bytes.length || !toolUseId || !requestId) throw new Error('Missing plan decision evidence');
  const path = join(dir, 'decision-' + after + '-' + createHash('sha256').update(toolUseId).digest('hex') + '.md');
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
  return { sessionId, toolUseId, requestId, after, path, sha256: createHash('sha256').update(bytes).digest('hex') };
}

export async function matchApproval(root: string, branch: string, baseline: string, decision: Approval, responsePlan: string) {
  const grants = (await eventsAt(root, branch)).filter(e => e.event === 'plan_approved' && e.seq > decision.after);
  const event = grants[0];
  if (grants.length !== 1 || event.payload.baseline !== baseline || event.payload.proposal !== decision.sha256) {
    throw new Error('Missing or mismatched native plan approval');
  }
  const snapshot = event.payload.planSnapshot;
  if (!snapshot || dirname(snapshot) !== '.katatay/local/' + branch + '/plans') throw new Error('Unexpected native plan snapshot');
  const bytes = await nativeFile(root, snapshot);
  const approved = await readFile(decision.path);
  if (!bytes.equals(approved) || !bytes.equals(Buffer.from(responsePlan))) throw new Error('Native plan snapshot differs from the operator decision');
  const retained = decision.path + '.native.md';
  await writeFile(retained, bytes, { flag: 'wx', mode: 0o600 });
  decision.retainedSnapshot = retained;
  decision.sequence = event.seq;
  decision.snapshot = snapshot;
}
