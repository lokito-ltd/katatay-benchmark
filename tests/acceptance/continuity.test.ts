import { readFile, readdir, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { main } from '../../src/bench.ts';
import { checked, workload } from '../../src/process.ts';
import { logEntries, reportPath, runSequence } from '../support/sequence.ts';
import { json } from '../support/store.ts';

type Pilot = Awaited<ReturnType<typeof runSequence>>;
const stores: string[] = [];
async function pilot(...args: Parameters<typeof runSequence>) {
  const run = await runSequence(...args);
  stores.push(run.store);
  return run;
}
afterAll(async () => {
  vi.unstubAllEnvs();
  await Promise.all(stores.map(store => rm(store, { recursive: true, force: true })));
});

describe('independent draft and submission releases', () => {
  let run: Pilot;
  beforeAll(async () => { run = await pilot('vanilla'); }, 90000);

  test('The second session starts from the exact product revision captured for the first change. [AC0008.1]', async () => {
    const { first, second, bin } = run;
    expect(run.code).toBe(0);
    expect(second.startingSha).toBe(first.snapshot.sha);
    expect(second.remote).toBe(first.remote);
    expect(second.session.id).not.toBe(first.session.id);
    const starts = await logEntries(join(bin, 'starts'));
    expect(starts.map(item => item.id)).toEqual([first.session.id, second.session.id]);
    expect(starts[1].files).not.toBe(starts[0].files);
    const git = (...args: string[]) => checked('git', ['--git-dir', first.remote, ...args]);
    expect(starts[1].before.trimEnd()).toBe(await git('show', first.snapshot.sha + ':src/service.ts'));
    expect(await git('rev-parse', second.snapshot.sha + '^')).toBe(first.snapshot.sha);
    expect(await git('rev-parse', first.ref)).toBe(first.snapshot.sha);
    expect(await git('rev-parse', second.ref)).toBe(second.snapshot.sha);
  });

  test('A private failure at the first step leaves the second public task identical to the one released after a pass. [AC0008.3]', async () => {
    const red = await pilot('vanilla', 'hardcoded');
    expect(red.first.evaluation.active).toEqual({ passed: 1, total: 2 });
    expect(run.first.evaluation.active).toEqual({ passed: 2, total: 2 });
    const [pass, fail] = await Promise.all([run, red].map(async result => (await logEntries(join(result.bin, 'starts')))[1]));
    expect(Buffer.from(pass.prompt)).toEqual(Buffer.from(fail.prompt));
    const task = (await json(join(workload, 'steps/02_submit/prompt.json'))).prompt;
    expect(pass.prompt.endsWith(task)).toBe(true);
    expect(run.first.session.turns[0].prompt).not.toContain(task);
    expect(pass.prompt).not.toContain('draft.retrieve');
  }, 90000);

  test('Each later session receives the selected preceding submission with its participant-authored code, tests and documentation. [AC0008.5]',async()=>{
    const starts=await logEntries(join(run.bin,'visible'));
    for (const file of ['src/shop.ts','tests/release-1.test.ts','README.md']) {
      expect(starts[1]).toContain(file);
      const prior=await checked('git',['--git-dir',run.first.remote,'show',run.first.snapshot.sha+':'+file]);
      expect(prior).toContain(file==='README.md'?'Release 1':file.endsWith('shop.ts')?'createServer':'storefront behaviour');
    }
  });

});

test('The second Katatay change starts on a fresh native branch with the prior revision as its target baseline. [AC0008.2]', async () => {
  const { first, second, code } = await pilot('katatay');
  expect(code).toBe(0);
  expect(second.katatay.branch).not.toBe(first.katatay.branch);
  expect(second.katatay.baseline).toBe(first.snapshot.sha);
  expect(second.katatay.events[0]).toMatchObject({ branch: second.katatay.branch, event: 'plan_approved', payload: { baseline: first.snapshot.sha } });
  expect(second.katatay.recorded.event).toBe('recorded');
  const priorLog = ':.katatay/state/' + first.katatay.branch;
  const tree = (sha: string) => checked('git', ['--git-dir', first.remote, 'rev-parse', sha + priorLog]);
  expect(await tree(second.snapshot.sha)).toBe(await tree(first.snapshot.sha));
  expect(second.evaluation.active).toEqual({ passed: 4, total: 4 });
}, 90000);

test('An incomplete first submission with a captured revision carries its actual product state into the second session. [AC0008.4]', async () => {
  const { first, second, code, bin, state } = await pilot('prompt-guardrails', 'incomplete');
  expect(code).toBe(1);
  expect(first.completion).toBe('incomplete');
  expect(first.ref).toBe('refs/heads/diagnostic/' + first.runId);
  expect(first.snapshot.sha).not.toBe(first.startingSha);
  expect(second.startingSha).toBe(first.snapshot.sha);
  const starts = await logEntries(join(bin, 'starts'));
  expect(starts[1].before.trimEnd()).toBe(await checked('git', ['--git-dir', first.remote, 'show', first.ref + ':src/service.ts']));
  expect(second.engineeringInstructions).toEqual(first.engineeringInstructions);
  expect(state.steps[0].attempts).toEqual([first.runId]);
}, 90000);
