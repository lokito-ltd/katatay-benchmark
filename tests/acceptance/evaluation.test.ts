import { readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { main } from '../../src/bench.ts';
import { root, run } from '../../src/process.ts';
import { capture, checkout } from '../../src/isolation/trajectory.ts';
import { score } from '../../src/evaluation/score.ts';
import { summarize } from '../../src/evaluation/scenarios.ts';
import { installDockerFixture, json, tempStore } from '../support/store.ts';

let store: string;
let bin: string;
let id: string;
let file: string;
let remote: string;
let sha: string;
beforeAll(async () => {
  store = await tempStore();
  bin = await installDockerFixture(store);
  expect(await main(['--workflow','vanilla','--workload','farewell'])).toBe(0);
  [id] = await readdir(join(store,'runs'));
  file = join(store,'runs',id,'result.json');
  const result = await json(file);
  remote = result.remote;
  sha = result.snapshot.sha;
},30000);
afterAll(async () => { vi.unstubAllEnvs(); await rm(store,{recursive:true,force:true}) });

test('A correct submission passes all five greeting and farewell scenarios. [AC0002.1]', async () => {
  const result = await json(file);
  expect(result.evaluation.active).toEqual({passed:5,total:5});
  expect(result.evaluation.newScenarios).toEqual({passed:3,total:3});
  expect(result.baseline.map((s: {id:string; status:string}) => [s.id,s.status])).toEqual([
    ['greeting.empty','passed'],['greeting.named','passed'],
  ]);
  expect(result.evaluation.regressions).toEqual({count:0,ids:[]});
  expect(result.startingSha).not.toBe(sha);
  expect(result.session.version).toBe('2.1.316 (Claude Code)');
  expect(result.developmentImage).toBe('sha256:fixture-image');
  expect(result.deliveryMs).toBeGreaterThan(0);
  expect(result.evaluatorMs).toBeGreaterThan(0);
  expect(await readFile(file,'utf8')).not.toContain('local-fixture-token');
  const calls: string[][] = (await readFile(join(bin,'calls'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  const turns = calls.filter(c=>c.includes('--output-format'));
  expect(turns).toHaveLength(2);
  for (const [index,turn] of turns.entries()) {
    expect(turn[turn.indexOf(index ? '--resume' : '--session-id') + 1]).toBe(result.session.id);
    expect(turn[turn.indexOf('--model')+1]).toBe('claude-opus-5-5');
    expect(turn).not.toContain('local-fixture-token');
  }
  const dev = calls.find(c=>c.includes('--detach'))!;
  expect(dev.filter(arg=>arg.startsWith('type=bind'))).toHaveLength(1);
  expect(dev).toContain('HOME=/home/participant');
  expect(dev).not.toContain('CLAUDE_CODE_OAUTH_TOKEN');
});

test('A submission that ignores the custom phrase fails only that scenario. [AC0002.2]', async () => {
  const tree = await checkout(remote,join(store,'faulty'),sha);
  const path = join(tree.files,'src/greeting.ts');
  await writeFile(path,(await readFile(path,'utf8')).replace('return phrase +', "return 'Goodbye' +"));
  const change = await capture(tree,sha,'custom-phrase');
  const results = await score(remote,change.sha,false);
  expect(results.filter(r=>r.status==='failed').map(r=>r.id)).toEqual(['farewell.custom']);
  expect(results.filter(r=>r.status==='passed')).toHaveLength(4);
  expect(results.find(r => r.id === 'farewell.custom')?.actual).toBe('Goodbye, Ada!');
},20000);

test('A previously passing greeting that fails in the submission is identified as a regression. [AC0002.3]', async () => {
  const result = await json(file);
  const current = await checkout(remote,join(store,'regression'),'main');
  const start = await current.command(['rev-parse','HEAD']);
  const path = join(current.files,'src/greeting.ts');
  await writeFile(path,(await readFile(path,'utf8')).replace('Hello, world!', 'Hi!'));
  const change = await capture(current,start,'greeting-regression');
  const evaluation = summarize(await score(remote,change.sha,false),result.baseline);
  expect(evaluation.regressions).toEqual({count:1,ids:['greeting.empty']});
  expect(evaluation.status).toBe('scored');
},20000);

test('Replaying the saved revision reproduces its scenario outcomes without contacting Claude. [AC0002.4]', async () => {
  const before = await readFile(file,'utf8');
  await writeFile(join(bin,'calls'),'');
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN',undefined);
  const cli = await run(process.execPath, [join(root, 'src/bench.ts'), '--replay', id]);
  expect(cli.code, cli.stderr).toBe(0);
  const files = await readdir(join(store,'runs',id));
  const replayName = files.find(name => name.startsWith('replay-') && name.endsWith('.json'));
  expect(replayName).toMatch(/^replay-.+\.json$/);
  const replayPath = join(await realpath(store), 'runs', id, replayName!);
  expect(cli.stdout.trim()).toBe('Replay evidence: ' + replayPath);
  const replay = await json(replayPath);
  expect(replay.submittedSha).toBe(sha);
  expect(replay.evaluation).toEqual(JSON.parse(before).evaluation);
  expect(await readFile(file,'utf8')).toBe(before);
  const calls = await readFile(join(bin,'calls'),'utf8');
  expect(calls).not.toContain('"exec"');
  expect(calls).not.toContain('--detach');
},20000);
