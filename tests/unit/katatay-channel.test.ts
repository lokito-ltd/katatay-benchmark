import { ChildProcess } from 'node:child_process';
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { sendKatatayTurn, type Channel } from '../../src/operator/katatay-channel.ts';
import { installKatatayTransport } from '../support/katatay.ts';
import { tempStore } from '../support/store.ts';

let store: string, bin: string, channel: Channel;
beforeEach(async () => {
  store = await realpath(await tempStore());
  bin = await installKatatayTransport(store,'scripted');
  const files = join(store,'files');
  await mkdir(files);
  channel = { container:'fixture', credential:'local-fixture-token', files, evidence:join(store,'private'), sessionId:'session', branch:'run', baseline:'base', approvals:[] };
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await rm(store,{recursive:true,force:true}); });

const assistant = { type:'assistant', session_id:'session', message:{
  model:'claude-opus-4-6', id:'a', usage:{output_tokens:7,other:'ignored'},content:[{type:'tool_use', id:'tool', name:'ExitPlanMode'}],
} };
const request = (input: object, tool_use_id = 'tool') => ({ type:'control_request', request_id:'request', request:{
  subtype:'can_use_tool', tool_name:'ExitPlanMode', tool_use_id, input,
} });
async function play(messages: unknown[], waitForReply = false) {
  await writeFile(join(bin,'wire'),'\n'+messages.map(e=>JSON.stringify(e)).join('\n')+'\n');
  if (waitForReply) await writeFile(join(bin,'await-response'),'');
  return sendKatatayTurn(channel, 'task', true);
}

test.each([
  [[{type:'system',subtype:'init',tools:['Read']}],'did not expose'],
  [[{...assistant,session_id:'other'}],'Mismatched Claude session'],
  [[{type:'user',message:{content:[]}}],'Mismatched Claude session'],
  [[{type:'control_request',request_id:'request',request:{subtype:'unexpected'}}],'Unexpected Claude control request'],
  [[assistant,request({},'other')],'Uncorrelated'],
  [[{...assistant,parent_tool_use_id:'subagent'},request({plan:'ok'})],'Uncorrelated'],
  [[assistant,request({})],'no session-bound plan'],
  [[assistant,request({planFilePath:'/other/plan.md'})],'no session-bound plan'],
  [[assistant,request({planFilePath:'/home/participant/.claude/plans/missing.md'})],'Could not capture presented plan'],
  [[assistant,request({plan:'contains local-fixture-token'})],'Credential found'],
  [[assistant,request({plan:'ok'}),request({plan:'ok'})],'duplicate plan permission',true],
  [[assistant,request({plan:'ok'})],'no confirmed native result',true],
  [[assistant,{type:'user',session_id:'session',message:{content:[{type:'tool_result',tool_use_id:'tool'}]},tool_use_result:{plan:'ok'}}],'lacks its correlated host decision'],
] as [unknown[], string, boolean?][])('rejects invalid permission evidence (%#)', async (messages, reason, waitForReply) => {
  const turn = await play(messages,waitForReply);
  expect(turn.status).toBe('incomplete');
  expect(turn.failure).toContain(reason);
  expect(turn.failure).not.toContain(channel.credential);
});
test('preserves last reported usage per assistant message on interruption', async () => {
  const turn = await play([assistant, assistant, {...assistant,message:{...assistant.message,id:'b',usage:{input_tokens:4, bytes:20, cached_tokens:'unknown'}}},
    request({planFilePath:'invalid'})]);
  expect(turn.usage).toEqual({output_tokens:7,input_tokens:4});
  expect(turn.models).toEqual(['claude-opus-4-6']);
});

const question = 'Which format should I use?';
const questionInput = {questions:[{question, options:[{label:'Short'}, {label:'Long', recommended:true}]}]};
const questionMessage = {...assistant, message:{model:'claude-opus-5-5', content:[
  {type:'tool_use', id:'choice', name:'AskUserQuestion', input:questionInput},
]}};
const permission = {type:'control_request', request_id:'permission', request:{
  subtype:'can_use_tool', tool_name:'AskUserQuestion', tool_use_id:'choice', input:questionInput,
}};

test('the participant receives its correlated recommended answer and the journal identifies the decision', async () => {
  const onEvent = vi.fn();
  channel.onEvent = onEvent;
  channel.turn = 2;
  const turn = await play([questionMessage, permission, {type:'result', session_id:'session', subtype:'success'}], true);
  expect(turn.status).toBe('completed');
  const answers = {[question]:'Long'};
  expect(JSON.parse(await readFile(join(bin, 'wire-response.json'), 'utf8'))).toEqual({
    type:'control_response', response:{subtype:'success', request_id:'permission', response:{
      behavior:'allow', updatedInput:{...questionInput, answers},
    }},
  });
  expect(onEvent).toHaveBeenCalledWith({session:'session', turn:2, sender:'participant', kind:'clarification-request',
    content:{requestId:'permission', toolUseId:'choice', selections:[
      {question, options:['Short', 'Long'], recommendation:'Long', answer:'Long', rule:'recommendation'},
    ]}});
  expect(onEvent).toHaveBeenCalledWith({session:'session', turn:2, sender:'operator', kind:'clarification', content:answers});
});

test.each([
  ['missing tool message', [permission], false],
  ['changed input', [questionMessage, {...permission, request:{...permission.request, input:{questions:[]}}}], false],
  ['repeated tool request', [questionMessage, permission, {...permission, request_id:'another'}], true],
] as const)('refuses a structured clarification with %s', async (_, messages, waitForReply) => {
  const turn = await play([...messages], waitForReply);
  expect(turn.status).toBe('incomplete');
  expect(turn.failure).toContain('Uncorrelated participant question');
});

test('marks a diagnostic field containing the credential as redacted', async () => {
  channel.evidence = join(store, channel.credential);
  await writeFile(channel.evidence, 'occupied');
  const turn = await play([assistant, request({plan:'approve'})]);
  expect(turn.failure).toContain('[redacted]');
  expect(turn.failure).not.toContain(channel.credential);
});

test('records a signalled transport exit and leaves the exited process alone', async () => {
  await writeFile(join(bin, 'docker'), '#!/bin/sh\nkill -TERM $$\n');
  const kill = vi.spyOn(ChildProcess.prototype, 'kill');
  const turn = await sendKatatayTurn(channel, 'task', true);
  expect(turn.exitCode).toBe(-1);
  expect(kill).not.toHaveBeenCalled();
});

test('terminates a running transport when its stream is invalid', async () => {
  await writeFile(join(bin, 'docker'), "#!/bin/sh\nprintf 'invalid-json\\n'\nexec sleep 3\n");
  const kill = vi.spyOn(ChildProcess.prototype, 'kill');
  const turn = await sendKatatayTurn(channel, 'task', true);
  expect(turn.status).toBe('incomplete');
  expect(kill).toHaveBeenCalledOnce();
});
