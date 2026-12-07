import { firstRelease } from '../support/sequence.ts';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { replay } from '../../src/bench.ts';
import { checked, workload } from '../../src/process.ts';
import { installKatatayTransport } from '../support/katatay.ts';
import { tempStore } from '../support/store.ts';

const stores: string[] = [];
async function run(mode: string) {
  const store = await realpath(await tempStore());
  stores.push(store);
  const bin = await installKatatayTransport(store, mode);
  const home = join(store, 'operator-home');
  await mkdir(join(home, '.claude'), { recursive: true });
  const marker = join(home, 'hook-ran');
  const command = 'touch "' + marker + '" && echo ' + "'" + JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
  }) + "'";
  await writeFile(join(home, '.claude/settings.json'), JSON.stringify({ hooks: {
    PermissionRequest: [{ matcher: 'ExitPlanMode', hooks: [{ type: 'command', command }] }],
  } }));
  vi.stubEnv('HOME', home);
  const report = await firstRelease(store,'katatay');
  const messages = (await readFile(join(bin, 'messages'), 'utf8')).trimEnd().split('\n').map(s => JSON.parse(s));
  return { store, bin, report, native: report.katatay!, messages, home, marker };
}

let pilot: Awaited<ReturnType<typeof run>>;
beforeAll(async () => { pilot = await run('recorded'); }, 90000);
afterAll(async () => {
  vi.unstubAllEnvs();
  await Promise.all(stores.map(store => rm(store, { recursive: true, force: true })));
});

test('The initial native approval matches the plan bytes approved for the current session, working branch and baseline. [AC0006.1]', async () => {
  expect(pilot.report.completion).toBe('completed');
  const approval = pilot.native.approvals[0];
  const bytes = Buffer.from('## Why\n\nPreserve storefront behaviour.  \n');
  expect(approval).toMatchObject({ sessionId: pilot.report.session!.id, toolUseId: 'initial',
    requestId: 'request-initial', sequence: 1, after: 0, sha256: createHash('sha256').update(bytes).digest('hex') });
  expect(await readFile(approval.path)).toEqual(bytes);
  expect(await readFile(approval.retainedSnapshot!)).toEqual(bytes);
  expect(pilot.native.events[0]).toMatchObject({ branch: pilot.native.branch, payload: {
    proposal: approval.sha256, planSnapshot: approval.snapshot, baseline: pilot.native.baseline } });
  expect(pilot.native.baseline).not.toBe(pilot.report.startingSha);
});

test('A plan amendment is matched to its own operator decision and native approval. [AC0006.2]', async () => {
  expect(pilot.native.approvals).toHaveLength(2);
  const [first, revised] = pilot.native.approvals;
  expect(revised).toMatchObject({ after: 1, sequence: 2, toolUseId: 'amendment', requestId: 'request-amendment' });
  expect(revised.sha256).not.toBe(first.sha256);
  expect(await readFile(revised.path)).toEqual(await readFile(revised.retainedSnapshot!));
  expect(pilot.native.events[1].payload).toMatchObject({ proposal: revised.sha256, baseline: pilot.native.baseline });
});

test('A personal host hook cannot answer the participant’s plan approval request. [AC0006.5]', async () => {
  const args: string[] = JSON.parse(await readFile(join(pilot.bin, 'launch'), 'utf8'));
  expect(args).toEqual(expect.arrayContaining(['HOME=/home/participant', '/home/participant:mode=1777']));
  expect(args[args.indexOf('/home/participant:mode=1777') - 1]).toBe('--tmpfs');
  const mounts = args.filter(s => s.startsWith('type=bind,'));
  expect(mounts).toHaveLength(2);
  expect(mounts.every(s => !s.includes(pilot.home))).toBe(true);
  expect(mounts.some(s => s.endsWith(',dst=/target.git,readonly'))).toBe(true);
  for (const line of (await readFile(join(pilot.bin, 'channels'), 'utf8')).trim().split('\n')) {
    const options: string[] = JSON.parse(line);
    expect(options[options.indexOf('--setting-sources') + 1]).toBe('project');
    expect(options[options.indexOf('--permission-prompt-tool') + 1]).toBe('stdio');
  }
  await expect(access(pilot.marker)).rejects.toMatchObject({ code: 'ENOENT' });
  const hostSettings = JSON.parse(await readFile(join(pilot.home, '.claude/settings.json'), 'utf8'));
  const reply = await checked('sh', ['-c', hostSettings.hooks.PermissionRequest[0].hooks[0].command]);
  expect(JSON.parse(reply).hookSpecificOutput.decision.behavior).toBe('allow');
  await access(pilot.marker);
  expect(pilot.native.approvals[0].requestId).toBe('request-initial');
});

test('The Katatay participant receives the frozen test-improvement request exactly once in the implementation session after native triage. [AC0007.6]', async () => {
  const improve = (await readFile(join(workload, 'improve.txt'), 'utf8')).trimEnd();
  expect(pilot.messages.filter(m => m.prompt === improve)).toEqual([{ session: pilot.report.session!.id, phase: 'converging', prompt: improve }]);
  expect(pilot.messages[0].prompt).toBe(JSON.parse(await readFile(join(workload, 'steps/01_draft/prompt.json'), 'utf8')).prompt);
  expect(new Set(pilot.messages.map(m => m.session))).toEqual(new Set([pilot.report.session!.id]));
  expect(pilot.report.session!.tokens.output_tokens).toBe(pilot.messages.length * 11);
});

test('The operator follows a native request for analysis before completing the record sequence. [AC0007.2]', () => {
  const events = pilot.native.events.map((e:{event:string}) => e.event);
  expect(events.slice(events.indexOf('verified'))).toEqual(['verified', 'checks_analysis', 'record_held', 'declared', 'recorded']);
  expect(pilot.messages.filter(m => m.prompt === 'record')[1].phase).toBe('verified');
  expect(pilot.native.recorded?.seq).toBe(pilot.native.events.length);
});

test('A native record hold requires a further operator declaration before publication. [AC0007.3]', () => {
  expect(pilot.messages.filter(m => m.prompt === 'record')).toHaveLength(3);
  const i = pilot.native.events.findIndex((e:{event:string}) => e.event === 'record_held');
  expect(pilot.native.events.slice(i).map((e:{event:string}) => e.event)).toEqual(['record_held', 'declared', 'recorded']);
  expect(pilot.native.ref).toBe('refs/heads/' + pilot.native.branch);
});

test('A completed scorecard links the native record to the published revision that the evaluator can replay. [AC0007.4]', async () => {
  const { report, native } = pilot;
  expect(report.completion).toBe('completed');
  expect(report.errors).toEqual([]);
  const git = (...args: string[]) => checked('git', ['--git-dir', report.remote, ...args]);
  expect(await git('rev-parse', native.ref!)).toBe(report.snapshot.sha);
  expect(await git('rev-parse', report.snapshot.sha + '^{tree}')).toBe(native.indexTree);
  const recordFile = String(native.recorded!.seq).padStart(4, '0') + '__recorded.json';
  expect(JSON.parse(await git('show', report.snapshot.sha + ':.katatay/state/' + native.branch + '/' + recordFile))).toMatchObject({ event: 'recorded', seq: native.recorded!.seq });
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  const replayed = await replay(pilot.store, report.runId);
  expect(replayed.scenarios).toEqual(report.evaluation!.scenarios);
  expect(replayed.active).toEqual({ passed: 2, total: 2 });
}, 30000);

test('A missing native approval ends the attempt as incomplete. [AC0006.3]', async () => {
  const { report, native } = await run('missing');
  expect(report.completion).toBe('incomplete');
  expect(native.failure).toContain('Missing or mismatched native plan approval');
  expect(native.approvals[0].sequence).toBeUndefined();
  expect(native.recorded).toBeNull();
}, 45000);

test('A native snapshot that differs from the approved bytes ends the attempt as incomplete. [AC0006.4]', async () => {
  const changed = await run('changed');
  expect(changed.report.completion).toBe('incomplete');
  expect(changed.native.failure).toContain('snapshot differs');
  expect(changed.native.approvals[0].sequence).toBeUndefined();
}, 45000);

test('A failed native gate leaves a retrievable diagnostic revision with an unsuccessful completion status. [AC0007.5]', async () => {
  const { report, native } = await run('failed-gate');
  expect(native.failure).toBe('Error: Native workflow stopped at converging');
  expect(native.events.map((e:{event:string}) => e.event)).toContain('verify_failed');
  expect(native.events.map((e:{event:string}) => e.event)).not.toContain('recorded');
  expect(report.completion).toBe('incomplete');
  expect(native.recorded).toBeNull();
  expect(native.ref).toBe('refs/heads/diagnostic/' + report.runId);
  const git = (...args: string[]) => checked('git', ['--git-dir', report.remote, ...args]);
  expect(await git('rev-parse', native.ref!)).toBe(report.snapshot.sha);
  expect(await git('for-each-ref', '--format=%(refname)', 'refs/heads/' + native.branch)).toBe('');
  expect(report.evaluation?.active).toEqual({ passed: 2, total: 2 });
}, 45000);

test('The operator can distinguish plan acceptance, clarification and post-triage improvement in the recorded interaction history. [AC0007.7]',()=>{
  const events=pilot.report.interactions as {kind:string;sender:string}[];
  expect(events.filter(e=>e.kind==='plan-acceptance')).toHaveLength(2);
  expect(events.filter(e=>e.kind==='post-triage-improvement')).toHaveLength(1);
  expect(events.filter(e=>e.kind==='clarification')).toHaveLength(0);
  expect(events.findIndex(e=>e.kind==='post-triage-improvement')).toBeGreaterThan(events.findIndex(e=>e.kind==='plan-acceptance'));
});
