import {readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {afterAll,beforeAll,expect,test,vi} from 'vitest';
import {replay} from '../../src/bench.ts';
import {logEntries,runSequence} from '../support/sequence.ts';

let pilot:Awaited<ReturnType<typeof runSequence>>;
beforeAll(async()=>{pilot=await runSequence('vanilla','late-regression');},90000);
afterAll(async()=>{vi.unstubAllEnvs(); if(pilot) await rm(pilot.store,{force:true,recursive:true});});
test('A previously passing scenario that fails at its unchanged version is reported as a regression. [AC0015.4]',()=>{
  expect(pilot.first.evaluation.active).toEqual({passed:2,total:2});
  expect(pilot.second.evaluation.regressions.ids).toContain('draft.retrieve');
});
test('A release scorecard reports active and new scenario passes with their respective denominators. [AC0015.5]',()=>{
  expect(pilot.first.evaluation).toMatchObject({active:{total:2,passed:2},newScenarios:{total:1,passed:1}});
  expect(pilot.second.evaluation.active.total).toBe(4);
  expect(pilot.second.evaluation.newScenarios.total).toBe(2);
});
test('A completed delivery retains its completion status when a private scenario fails. [AC0004.4]',()=>{
  expect(pilot.second.completion).toBe('completed');
  expect(pilot.second.evaluation.scenarios).toContainEqual(expect.objectContaining({id:'draft.retrieve',status:'failed'}));
});
test('Replaying a saved HTTP submission reproduces its private outcomes without a participant session. [AC0015.6]',async()=>{
  const before=await readFile(join(pilot.bin,'messages'));
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN',undefined);
  const result=await replay(pilot.store,pilot.first.runId);
  expect(result.scenarios).toEqual(pilot.first.evaluation.scenarios);
  expect(await readFile(join(pilot.bin,'messages'))).toEqual(before);
},30000);
test('A participant that asks no question receives no clarification message. [AC0014.5]',async()=>{
  expect((await logEntries(join(pilot.bin,'messages'))).map(m=>m.prompt)).toEqual(pilot.state.schedule.releases.map((r:{task:string})=>r.task));
});
test('A participant environment cannot read future releases, private evaluation material or another trajectory. [AC0015.3]',async()=>{
  const [visible]=await logEntries(join(pilot.bin,'visible'));
  expect(visible).toEqual(expect.arrayContaining(['src/service.ts','tests/example.test.ts','catalogue.json']));
  expect(visible.join('\n')).not.toMatch(/steps|calibration|trajectories|draft.retrieve|orders\/helpers|runs\//);
  const calls:string[][]=await logEntries(join(pilot.bin,'calls'));
  for(const args of calls.filter(c=>c.includes('--workdir'))) expect(args.filter(a=>a.startsWith('type=bind'))).toEqual([expect.stringMatching(/,target=\/product$/)]);
});
test('Requests in one scenario observe the same running service and independent scenarios start from clean fixture data. [AC0015.1]',async()=>{
  const calls:string[][]=await logEntries(join(pilot.bin,'calls'));
  const servers=calls.filter(c=>c.includes('--network=none')&&c.includes('--detach')).map(c=>c[c.indexOf('--name')+1]);
  expect(new Set(servers).size).toBe(servers.length);
  const draft=servers.find(name=>calls.filter(c=>c.includes(name+'-client')&&c.includes('POST')&&c.includes('/orders')).length===2)!;
  expect(draft).toBeTruthy();
  expect(calls.filter(c=>c.includes(draft+'-client')&&c.includes('GET'))).toHaveLength(2);
  expect(pilot.first.evaluation.scenarios).toContainEqual({id:'draft.retrieve',status:'passed',version:1});
});
test('The submitted service cannot read evaluator files, private assertions or host credentials. [AC0015.2]',async()=>{
  const calls:string[][]=await logEntries(join(pilot.bin,'calls'));
  const products=calls.filter(c=>c.includes('--network=none')&&c.includes('--detach'));
  expect(products.length).toBeGreaterThan(1);
  for(const args of products){
    expect(args.filter(arg=>arg.startsWith('type=bind'))).toEqual([expect.stringMatching(/,dst=\/submission,readonly$/)]);
    expect(args.filter((_,i)=>args[i-1]==='--env')).toEqual(['HOME=/tmp','PORT=3000']);
    expect(args).toContain('--read-only');
  }
});
