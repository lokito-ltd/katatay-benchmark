import { createHash } from 'node:crypto';
import { readFile,rm,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll,beforeAll,expect,test,vi } from 'vitest';
import { replay } from '../../src/bench.ts';
import { root } from '../../src/process.ts';
import { firstRelease,logEntries,sequenceStore } from '../support/sequence.ts';
import type { Workflow } from '../../src/run-evidence.ts';

async function pilot(workflow:Workflow,mode:string) {
  const {store,bin}=await sequenceStore(workflow,mode);
  const report=await firstRelease(store,workflow);
  const messages=await logEntries(join(bin,'messages'));
  return {store,bin,report,messages};
}
let vanilla:Awaited<ReturnType<typeof pilot>>, guard:typeof vanilla;
beforeAll(async()=>{
  vanilla=await pilot('vanilla','offers');
  guard=await pilot('prompt-guardrails','asks');
},90000);
afterAll(async()=>{vi.unstubAllEnvs();for(const p of [vanilla,guard]) if(p) await rm(p.store,{force:true,recursive:true});});
test('A vanilla participant receives the exact release request once and finishes without an unsolicited follow-up. [AC0001.6]',()=>{
  expect(vanilla.messages).toEqual([{session:vanilla.report.session.id,prompt:vanilla.report.release.task}]);
});
test('An optional offer of additional work after completion ends delivery without a clarification reply. [AC0014.6]',()=>{
  expect(vanilla.report.session.turns[0].finalText).toContain('Would you like');
  expect(vanilla.messages).toHaveLength(1);
  expect(vanilla.report.completion).toBe('completed');
});
test('The guardrails scorecard identifies the exact engineering instructions supplied to the participant. [AC0005.3]',async()=>{
  const path='workloads/orders/guardrails/engineering-instructions-v1.md';
  const text=(await readFile(join(root,path),'utf8')).trimEnd();
  expect(guard.report.engineeringInstructions).toEqual({path,text,sha256:createHash('sha256').update(text).digest('hex')});
});
test('The initial user message contains the exact product request followed by one copy of the frozen guardrails. [AC0005.5]',()=>{
  expect(guard.messages[0].prompt).toBe(vanilla.report.release.task+'\n\n'+guard.report.engineeringInstructions.text);
});
test('A guardrails release completes without a separate operator plan approval or test-improvement request. [AC0005.6]',()=>{
  expect(guard.report.completion).toBe('completed');
  expect(guard.report.dispatches.map((d:{purpose:string})=>d.purpose)).toEqual(['product','clarification']);
  expect(guard.report.katatay).toBeNull();
});
test('A clarification reply contains only the selected answers and does not repeat the guardrails. [AC0005.7]',()=>{
  expect(guard.messages.slice(1)).toEqual([{session:guard.report.session.id,prompt:'large'}]);
});
test('The saved interaction identifies each question, ordered options, recommendation, answer sent and rule used. [AC0014.7]',()=>{
  const requested=guard.report.interactions.find((e:{kind:string})=>e.kind==='clarification-request');
  expect(requested).toMatchObject({session:guard.report.session.id,turn:1,content:[{question:'Which format should I use: small or large?',
    options:['small','large'],recommendation:'large',answer:'large',rule:'recommendation'}]});
  expect(guard.report.interactions).toContainEqual({kind:'clarification',sender:'operator',turn:2,session:requested.session,content:'large'});
});
test('Captured revisions from either workflow can be scored and replayed with the same behavioural and participant measurements. [AC0005.4]',async()=>{
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN',undefined);
  for(const p of [vanilla,guard]) {
    vi.stubEnv('PATH',p.bin+':'+process.env.PATH);
    const result=await replay(p.store,p.report.runId);
    expect(result.scenarios).toEqual(p.report.evaluation.scenarios);
    for(const key of ['suite','coverage','mutation'] as const) expect(result.participant[key]).toEqual(p.report.participant[key]);
  }
},60000);
