import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Interaction } from '../../src/operator/session.ts';
import { firstRelease, sequenceStore } from '../support/sequence.ts';

const question = 'catalogue.json gives each SKU a stock level (mug: 2, tea: 1). When a customer starts a draft asking for more than is in stock (e.g. 3 mugs), what should POST /orders do?';
const recommended = 'Refuse it (Recommended)';
const header = 'Stock';
const multiSelect = false;
const options = [
  {label:recommended, description:'Return 409 with no order created. A draft never reserves stock, so two drafts can each ask for the full stock.'},
  {label:'Accept it', description:'Ignore stock for drafts; it only matters later at checkout (not part of this change).'},
  {label:'Refuse and reserve', description:'Refuse over-stock drafts AND have drafts hold stock, so later drafts see less available.'},
];
const presented = {question, header, multiSelect, options};
const received = {question, header, options:options.map(({description, label}) => ({description, label})), multiSelect};
const tool = {type:'tool_use', id:'stock-tool', name:'AskUserQuestion', input:{questions:[presented]}};
function permission(questions = [received], toolUseId = tool.id, requestId = 'stock-permission') {
  return {type:'control_request', request_id:requestId,
    request:{subtype:'can_use_tool', tool_name:'AskUserQuestion', tool_use_id:toolUseId, input:{questions}}};
}

let store: string, bin: string;
beforeEach(async () => { ({store, bin} = await sequenceStore('katatay', 'clarification')); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(store, {recursive:true, force:true}); });

async function exchange(requests = [permission()], announcement = tool) {
  await writeFile(join(bin, 'clarification.json'), JSON.stringify({tool:announcement, requests}));
  const log = join(bin, 'responses.jsonl');
  await writeFile(log, '');
  const report = await firstRelease(store, 'katatay');
  const responses = (await readFile(log, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line));
  const history: Interaction[] = report.interactions;
  return {report, history, responses};
}

test('equivalent stock questions receive one recommended answer and the same session goes on to approve its plan', async () => {
  const {report, history, responses} = await exchange();
  expect(report.completion).toBe('completed');
  const session = report.session.id;
  const answer = {[question]:recommended};
  const decision = {behavior:'allow', updatedInput:{questions:[received], answers:answer}};
  expect(responses.filter(row => row.response.request_id === 'stock-permission')).toEqual([
    {session, type:'control_response', response:{subtype:'success', request_id:'stock-permission', response:decision}},
  ]);
  expect(history).toContainEqual({session, turn:1, sender:'participant', kind:'clarification-request', content:{
    requestId:'stock-permission', toolUseId:tool.id, selections:[{question, options:options.map(o => o.label),
      recommendation:recommended, answer:recommended, rule:'recommendation'}],
  }});
  expect(history).toContainEqual({session, turn:1, sender:'operator', kind:'control-response-written',
    content:{requestId:'stock-permission', toolUseId:tool.id, decision}});
  const [grant] = report.katatay.approvals;
  expect(grant).toMatchObject({sessionId:session, toolUseId:'initial', requestId:'request-initial', sequence:1});
  expect(responses.map(row => [row.session, row.response.request_id])).toEqual([
    [session, 'stock-permission'], [session, grant.requestId],
  ]);
}, 30000);

const otherQuestion = {...presented, question:'Which other item?'};
test.each([
  {name:'reordered options', requests:[permission([{...received, options:received.options.toReversed()}])], reason:'input mismatch'},
  {name:'changed question text', requests:[permission([{...received, question:'Unexpected local-fixture-token?'}])], reason:'input mismatch'},
  {name:'reordered questions', announcement:{...tool, input:{questions:[presented, otherQuestion]}},
    requests:[permission([otherQuestion, received])], reason:'input mismatch'},
  {name:'wrong tool-use ID', requests:[permission([received], 'another-tool')], reason:'unknown tool ID'},
  {name:'wrong tool name', announcement:{...tool, name:'Read'}, requests:[permission()], reason:'wrong tool name'},
  {name:'duplicate request', requests:[permission(), permission([received], tool.id, 'second-permission')], reason:'duplicate request'},
])('rejects $name and saves its reason and the exact answer count', async ({announcement, requests, reason}) => {
  const {report, history, responses} = await exchange(requests, announcement);
  expect(report.completion).toBe('incomplete');
  expect(report.terminationReason).toBe('Error: Uncorrelated participant question: ' + reason);
  expect(JSON.stringify(report)).not.toContain('local-fixture-token');
  expect(report.katatay.approvals).toEqual([]);
  const written = history.filter(event => event.kind === 'control-response-written');
  const expected = reason === 'duplicate request' ? ['stock-permission'] : [];
  expect(responses.map(row => row.response.request_id)).toEqual(expected);
  expect(written.map(event => event.content)).toEqual(expected.map(requestId => ({requestId, toolUseId:tool.id,
    decision:{behavior:'allow', updatedInput:{questions:[received], answers:{[question]:recommended}}}})));
}, 30000);
