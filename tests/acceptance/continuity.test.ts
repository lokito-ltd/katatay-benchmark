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

describe('first change passes, second introduces a greeting regression', () => {
  let run: Pilot;
  beforeAll(async () => { run = await pilot('vanilla', 'greeting-regression'); }, 90000);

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
    expect(starts[1].before.trimEnd()).toBe(await git('show', first.snapshot.sha + ':src/greeting.ts'));
    expect(await git('rev-parse', second.snapshot.sha + '^')).toBe(first.snapshot.sha);
    expect(await git('rev-parse', first.ref)).toBe(first.snapshot.sha);
    expect(await git('rev-parse', second.ref)).toBe(second.snapshot.sha);
  });

  test('The second scorecard measures both friend fallback cases among its six active scenarios. [AC0009.1]', () => {
    const { evaluation } = run.second;
    expect(evaluation.active).toEqual({ passed: 5, total: 6 });
    expect(evaluation.newScenarios).toEqual({ passed: 2, total: 2 });
    expect(evaluation.scenarios).toEqual(expect.arrayContaining([
      { id: 'farewell.empty', version: 2, status: 'passed', actual: 'Goodbye, friend!' },
      { id: 'farewell.empty-custom', version: 1, status: 'passed', actual: 'See you, friend!' },
    ]));
  });

  test('A formerly passing unchanged greeting that fails at step two is reported as a regression. [AC0009.2]', () => {
    expect(run.first.evaluation.active).toEqual({ passed: 5, total: 5 });
    expect(run.second.evaluation.regressions).toEqual({ count: 1, ids: ['greeting.empty'] });
  });

  test('Replacing the empty-name farewell expectation retires its earlier version from the regression comparison. [AC0009.3]', async () => {
    const red = await pilot('prompt-guardrails', 'keep-world');
    expect(red.code).toBe(0);
    expect(red.first.evaluation.scenarios).toContainEqual({ id: 'farewell.empty', version: 1, status: 'passed', actual: 'Goodbye, world!' });
    expect(red.second.evaluation.scenarios).not.toContainEqual(expect.objectContaining({ id: 'farewell.empty', version: 1 }));
    expect(red.second.evaluation.newScenarios).toEqual({ passed: 0, total: 2 });
    expect(red.second.evaluation.regressions).toEqual({ count: 0, ids: [] });
  }, 90000);

  test('A private failure at the first step leaves the second public task identical to the one released after a pass. [AC0008.3]', async () => {
    const red = await pilot('vanilla', 'wrong-fallback');
    expect(red.first.evaluation.active).toEqual({ passed: 4, total: 5 });
    expect(run.first.evaluation.active).toEqual({ passed: 5, total: 5 });
    const [pass, fail] = await Promise.all([run, red].map(async result => (await logEntries(join(result.bin, 'starts')))[1]));
    expect(Buffer.from(pass.prompt)).toEqual(Buffer.from(fail.prompt));
    const task = (await json(join(workload, 'steps/02_friend_fallback/prompt.json'))).prompt;
    expect(pass.prompt.endsWith(task)).toBe(true);
    expect(run.first.session.turns[0].prompt).not.toContain(task);
    expect(pass.prompt).not.toContain('everybody');
  }, 90000);

  test('Replaying a second-step submission uses its saved revision and second-step scenario versions. [AC0009.4]', async () => {
    vi.stubEnv('FAREWELL_STORE', run.store);
    vi.stubEnv('PATH', run.bin + ':' + process.env.PATH);
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
    const second = run.second;
    const file = reportPath(run.store, second.runId);
    const bytes = await readFile(file);
    expect(await main(['--replay', second.runId])).toBe(0);
    const replay = (await readdir(dirname(file))).find(name => /^replay-.*\.json$/.test(name))!;
    expect(await json(join(dirname(file), replay))).toMatchObject({
      submittedSha: second.snapshot.sha, startingSha: run.first.snapshot.sha, evaluation: second.evaluation,
      release: second.release, scheduleDigest: second.scheduleDigest,
    });
    expect(await readFile(file)).toEqual(bytes);
  }, 30000);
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
  expect(second.evaluation.active).toEqual({ passed: 6, total: 6 });
}, 90000);

test('An incomplete first submission with a captured revision carries its actual product state into the second session. [AC0008.4]', async () => {
  const { first, second, code, bin, state } = await pilot('prompt-guardrails', 'incomplete');
  expect(code).toBe(1);
  expect(first.completion).toBe('incomplete');
  expect(first.ref).toBe('refs/heads/diagnostic/' + first.runId);
  expect(first.snapshot.sha).not.toBe(first.startingSha);
  expect(second.startingSha).toBe(first.snapshot.sha);
  const starts = await logEntries(join(bin, 'starts'));
  expect(starts[1].before.trimEnd()).toBe(await checked('git', ['--git-dir', first.remote, 'show', first.ref + ':src/greeting.ts']));
  expect(second.engineeringInstructions).toEqual(first.engineeringInstructions);
  expect(state.steps[0].attempts).toEqual([first.runId]);
}, 90000);
