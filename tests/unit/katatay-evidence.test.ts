import { mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { captureDecision, eventsAt, matchApproval, nativeFile, type NativeEvent } from '../../src/operator/katatay-evidence.ts';
import { nextPrompt, prepareKatatay } from '../../src/operator/katatay.ts';
import { tempStore, trajectory } from '../support/store.ts';
import { capture } from '../../src/isolation/trajectory.ts';
import { checked } from '../../src/process.ts';

let store: string;
beforeEach(async () => { store = await realpath(await tempStore()); });
afterEach(async () => { await rm(store, { recursive: true, force: true }); });

test('rejects missing or reused decision evidence before changing its bytes', async () => {
  for (const [id, req, bytes] of [['', 'req', 'a'], ['tool', '', 'a'], ['tool','req','']]) {
    await expect(captureDecision(store,'session',id,req,Buffer.from(bytes),0)).rejects.toThrow('Missing');
  }
  const original = await captureDecision(store,'session','tool','req',Buffer.from('original'),0);
  await expect(captureDecision(store,'session','tool','req2',Buffer.from('replacement'),0)).rejects.toMatchObject({code:'EEXIST'});
  expect(await readFile(original.path,'utf8')).toBe('original');
});

test('rejects a directory, a symlink, or a path outside the private evidence root', async () => {
  await writeFile(join(store,'source'),'content');
  await symlink('source', join(store,'alias'));
  await mkdir(join(store,'folder'));
  for (const path of ['../other', 'alias', 'folder']) await expect(nativeFile(store,path)).rejects.toThrow('Invalid');
});

test('logbook must identify the branch and contiguous events before it can confirm a grant', async () => {
  const dir = join(store,'.katatay/state/run');
  expect(await eventsAt(store,'run')).toEqual([]);
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,'ignore-me'),'other data');
  for (const entry of [{ seq: 2, event: 'plan_approved', branch: 'run' }, { seq: 1, event: 'recorded', branch: 'run' },
    { seq: 1, event: 'plan_approved', branch: 'other' }]) {
    await writeFile(join(dir,'0001__plan_approved.json'), JSON.stringify(entry));
    await expect(eventsAt(store,'run')).rejects.toThrow('Unexpected native logbook');
  }
  await symlink('run',join(store,'.katatay/state/other'));
  await expect(eventsAt(store,'other')).rejects.toThrow('Invalid native logbook path');
});

test('requires the pinned baseline, digest, current snapshot directory and matching tool result', async () => {
  const decision = await captureDecision(store, 'session','tool','request',Buffer.from('bytes'),0);
  const dir = join(store,'.katatay/state/run');
  const snapshot = '.katatay/local/run/plans/file.md';
  await mkdir(dir,{recursive:true});
  await mkdir(join(store,'.katatay/local/run/plans'),{recursive:true});
  await writeFile(join(store,snapshot),'bytes');
  for (const [baseline, proposal, planSnapshot, response, expected] of [
    ['other',decision.sha256,snapshot,'bytes','mismatched'],
    ['base','other',snapshot,'bytes','mismatched'],
    ['base',decision.sha256,'','bytes','Unexpected native plan snapshot'],
    ['base',decision.sha256,'other/file.md','bytes','Unexpected native plan snapshot'],
    ['base',decision.sha256,snapshot,'different','snapshot differs'],
  ]) {
    await writeFile(join(dir,'0001__plan_approved.json'),JSON.stringify({seq:1,branch:'run',event:'plan_approved',payload:{baseline,proposal,planSnapshot}}));
    await expect(matchApproval(store,'run','base',decision,response)).rejects.toThrow(expected);
    expect(decision.sequence).toBeUndefined();
  }
});

const event = (seq: number, name: string): NativeEvent => ({seq, event:name, payload:{}});
test('stops on stale native receipts, a stalled turn or a record without an operator declaration', () => {
  const triaged = [event(1,'triaged')];
  expect(nextPrompt('implementing',triaged,false,null,1)).toBe('incomplete');
  expect(nextPrompt('open',triaged,false,null)).toBe('incomplete');
  expect(nextPrompt('verified',triaged,true,1)).toBe('incomplete');
  expect(nextPrompt('recorded',[event(1,'recorded')],true,1)).toBe('incomplete');
  expect(nextPrompt('recorded',[event(2,'recorded')],false,1)).toBe('incomplete');
  expect(nextPrompt('recorded',[event(2,'recorded')],true,null)).toBe('incomplete');
  expect(nextPrompt('verified',[...triaged,event(2,'verified')],true,1)).toBe('record');
  expect(nextPrompt('verified',triaged,false,null)).toBe('improve');
});

test.each([
  ['different','Katatay 0.3.0\nSchema 1','phase open','tool version mismatch'],
  ['2.1.316 (Claude Code)','Katatay 0.2.0\nSchema 1','phase open','tool version mismatch'],
  ['2.1.316 (Claude Code)','Katatay 0.3.0\nSchema 1','phase implementing','Unclean'],
  ['2.1.316 (Claude Code)','Katatay 0.3.0\nSchema 1','phase open\nWARNING extra hook','Unclean'],
])('refuses incompatible participant setup (%s, %s, %s)', async (claude,ktty,state,reason) => {
  const exec = vi.fn(async (command: string, ...args: string[]) => {
    if (command === 'claude') return claude;
    if (args.includes('version')) return ktty;
    return state;
  });
  await expect(prepareKatatay(exec,'run','base')).rejects.toThrow(reason);
});

test('a changed worktree cannot be pushed under a previously recorded index', async () => {
  const { remote, sha, tree } = await trajectory(store);
  const recordedIndex = await tree.command(['write-tree']);
  await writeFile(join(tree.files, 'partial.txt'), 'preserved\n');
  const ref = 'refs/heads/run-controlled';
  await expect(capture(tree, sha, 'controlled', undefined, { ref, tree: recordedIndex })).rejects.toThrow('differs from the native recorded index');
  const git = (...args: string[]) => checked('git', ['--git-dir', remote, ...args]);
  expect(await git('for-each-ref', '--format=%(refname)', ref)).toBe('');
  const partial = await capture(tree, sha, 'controlled', undefined, { ref: 'refs/heads/diagnostic/controlled' });
  expect(await git('show', partial.sha + ':partial.txt')).toBe('preserved');
  expect(await git('rev-parse', 'main')).toBe(sha);
});

test('an unchanged diagnostic ref resolves to the starting SHA', async () => {
  const { remote, sha, tree } = await trajectory(store);
  const ref = 'refs/heads/diagnostic/unchanged';
  expect(await capture(tree, sha, 'unchanged', undefined, { ref })).toEqual({ status: 'unchanged', sha });
  expect(await checked('git', ['--git-dir', remote, 'rev-parse', ref])).toBe(sha);
});
