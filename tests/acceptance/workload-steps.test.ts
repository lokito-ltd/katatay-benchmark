import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { main } from '../../src/bench.ts';
import * as host from '../../src/process.ts';
import type { Report } from '../../src/run-evidence.ts';
import { logEntries, manifest, reportPath, sequenceStore } from '../support/sequence.ts';
import { json } from '../support/store.ts';

const prompts = ['Publish one and two.', 'Add three.', 'Revise two and add four.', 'Remove three.'];
const active = [['ac1', 'ac2'], ['ac1', 'ac2', 'ac3'], ['ac1', 'ac2', 'ac3', 'ac4'], ['ac1', 'ac2', 'ac4']];
let store: string;
let bin: string;
let checkout: string;
let reports: Report[];
let replay: Report;
let starts: { prompt: string; files: string }[];

// Each release is authored solely through its new folder. Non-padded numbers
// and reverse creation order distinguish numeric discovery from lexical order.
beforeAll(async () => {
  ({ store, bin } = await sequenceStore('vanilla', 'authored-releases'));
  checkout = join(store, 'workload');
  await cp(host.workload, checkout, { recursive: true, filter: p => !['steps', 'node_modules'].includes(p.split('/').at(-1)!) });
  const helper = join(checkout, 'helpers', 'shared.ts');
  await mkdir(join(checkout, 'helpers'), {recursive:true});
  await writeFile(helper, "export const expected = (id: string) => 'private-expected-' + id;");
  const folders = ['1_first', '2_add_three', '10_revise_two', '20_remove_three'];
  const submissions: Record<string, string> = {};
  for (const i of [3, 2, 1, 0]) {
    const dir = join(checkout, 'steps', folders[i]);
    await mkdir(join(dir, 'tests'), { recursive: true });
    await writeFile(join(dir, 'prompt.json'), JSON.stringify({ id: folders[i], prompt: prompts[i] }));
    const values: Record<string, string> = {};
    for (const id of active[i]) {
      const revised = i >= 2 && id === 'ac2';
      const key = revised ? 'two-revised' : id;
      values[id] = 'private-expected-' + key;
      const source = [
        "import { check, expect } from '#benchmark';",
        "import { expected } from '#helpers/shared';",
        revised ? 'export const version = 2;' : '',
        "export default check(async call => {",
        (i >= 2 && id === 'ac1' ? '    ' : '  ') + "expect((await call('GET', '/" + id + "')).body).toBe(expected('" + key + "'));",
        '});',
      ].join('\n');
      await writeFile(join(dir, 'tests', id + '.ts'), source);
    }
    if (i === 2) { values.ac1 = 'incorrect'; values.ac2 = 'private-expected-ac2'; }
    submissions[prompts[i]] = "import {createServer} from 'node:http'; export const createShop = () => createServer((req,res) => res.end(JSON.stringify((" + JSON.stringify(values) + ")[req.url.slice(1)])));";
  }
  await writeFile(join(bin, 'submissions.json'), JSON.stringify(submissions));
  vi.spyOn(host, 'workload', 'get').mockReturnValue(checkout);
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  await expect(main(['--workflow', 'vanilla', '--workload', 'orders', '--steps', '4'])).rejects.toThrow('Development needs');
  const state = await manifest(store);
  await writeFile(helper, "throw new Error('edited after launch');");
  await writeFile(join(checkout, 'steps', folders[1], 'prompt.json'), JSON.stringify({ id: 'edited', prompt: 'Edited after launch' }));
  await rm(join(checkout, 'steps', folders[1], 'tests', 'ac3.ts'));
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'local-fixture-token');
  expect(await main(['--resume', state.trajectoryId])).toBe(0);
  starts = await logEntries(join(bin, 'starts'));
  reports = await Promise.all(state.steps.map((s: {attempts: string[]}) => json(reportPath(store, s.attempts[0]))));
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  const earlier = reports[1];
  const original = await readFile(reportPath(store, earlier.runId));
  expect(await main(['--replay', earlier.runId])).toBe(0);
  const dir = join(store, 'runs', earlier.runId);
  const name = (await readdir(dir)).find(f => /^replay-.*\.json$/.test(f))!;
  replay = await json(join(dir, name));
  expect(await readFile(join(dir, 'result.json'))).toEqual(original);
}, 90000);

afterAll(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (store) await rm(store, { recursive: true, force: true });
});

test('Adding a fourth step folder makes its prompt and suite runnable in numeric release order without a runner edit. [AC0011.1]', () => {
  expect(starts.map(s => s.prompt)).toEqual(prompts);
  expect(reports.map(r => r.release!.id)).toEqual(['1_first', '2_add_three', '10_revise_two', '20_remove_three']);
  expect(reports.slice(1).map(r => r.startingSha)).toEqual(reports.slice(0, -1).map(r => r.snapshot.sha));
});

test('Each submitted revision is scored against exactly the private tests present in its step folder. [AC0011.2]', () => {
  expect(reports.map(r => r.evaluation!.scenarios.map(s => s.id))).toEqual(active);
  expect(reports.map(r => r.evaluation!.scenarios.map(s => s.version))).toEqual([[1,1], [1,1,1], [1,2,1,1], [1,2,1]]);
  expect(reports.map(r => r.evaluation!.active)).toEqual([
    { passed: 2, total: 2 }, { passed: 3, total: 3 }, { passed: 2, total: 4 }, { passed: 3, total: 3 },
  ]);
});

test('A copied test retains its regression history across a formatting edit at the same declared version. [AC0011.3]', () => {
  const third = reports[2].evaluation!;
  expect(third.changes.edited).toEqual(['ac1']);
  expect(third.regressions).toEqual({ count: 1, ids: ['ac1'] });
  expect(reports[3].evaluation!.changes.edited).toEqual([]);
});

test('A test with a revised declared version counts as a revised expectation at that step. [AC0011.4]', () => {
  const third = reports[2].evaluation!;
  expect(third.changes).toMatchObject({ revised: ['ac2'], added: ['ac4'], retired: [] });
  expect(third.newScenarios).toEqual({ passed: 1, total: 2 });
  expect(third.scenarios.find(s => s.id === 'ac2')).toMatchObject({ version: 2, status: 'failed' });
});

test('Removing a test from a later step retires it from that step’s score and preserves its earlier results. [AC0011.5]', () => {
  expect(reports[3].evaluation!.changes.retired).toEqual(['ac3']);
  expect(reports[3].evaluation!.scenarios.map(s => s.id)).not.toContain('ac3');
  expect(replay.evaluation!.scenarios.find(s => s.id === 'ac3')).toMatchObject({ version: 1, status: 'passed' });
});

test('Editing the workload after launch leaves the frozen prompt and suite used by resume and replay intact. [AC0011.6]', () => {
  expect(starts[1].prompt).toBe(prompts[1]);
  expect(replay.release).toEqual(reports[1].release);
  expect(replay.snapshot.sha).toBe(reports[1].snapshot.sha);
  expect(replay.evaluation).toEqual(reports[1].evaluation);
  expect(replay.evaluation!.active).toEqual({ passed: 3, total: 3 });
});

test('The participant receives its released public prompt while the private step suites stay on the trusted host. [AC0011.7]', async () => {
  const calls: string[][] = await logEntries(join(bin, 'calls'));
  const visible: string[][] = await logEntries(join(bin, 'visible'));
  expect(visible).toHaveLength(4);
  const containers = calls.filter(args => args.some(a=>a.endsWith(',target=/product')));
  for (const [i, args] of containers.entries()) {
    expect(args.filter(arg => arg.startsWith('type=bind'))).toEqual(['type=bind,source=' + starts[i].files + ',target=/product']);
    expect(visible[i].join('\n')).not.toMatch(/prompt\.json|shared\.ts|ac[1-4]\.ts/);
    const turns = reports[i].session!.turns.map(t => t.prompt);
    expect(turns[0]).toBe(prompts[i]);
    expect(turns.join('\n')).not.toContain('#benchmark');
    for (const future of prompts.slice(i + 1)) expect(turns.join('\n')).not.toContain(future);
  }
  expect(containers).toHaveLength(4);
});
