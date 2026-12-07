import { realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
const options = { model:'claude-opus-5-5', task:'Task', improvement:'Improve', container:'katatay-test', onTurn:async()=>{}, onEvent:async()=>{} };
import * as processTools from '../../src/process.ts';
import * as native from '../../src/operator/katatay.ts';
import * as channel from '../../src/operator/katatay-channel.ts';
import * as images from '../../src/operator/katatay-image.ts';
import { ContainerStopError } from '../../src/operator/session.ts';
import { installDockerFixture, tempStore, trajectory } from '../support/store.ts';

let store: string;
beforeEach(async () => { store = await realpath(await tempStore()); });
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(store, { recursive: true, force: true });
});

test.each(['unconfirmed', 'stop-error'] as const)('a completed Claude turn cannot publish an unconfirmed plan (%s)', async mode => {
  const {tree, sha} = await trajectory(store);
  const nativeState = native.katatayEvidence('controlled');
  vi.spyOn(processTools,'checked').mockImplementation(async (program,args) => {
    expect(program).toBe('docker');
    if (mode === 'stop-error' && args[0] === 'rm') throw new Error('engine stopped responding');
    if (args.includes('claude')) return '2.1.316 (Claude Code)';
    if (args.includes('version')) return 'Katatay 0.3.0\nSchema 1';
    if (args.includes('show')) return 'phase open';
    return '';
  });
  vi.spyOn(channel,'sendKatatayTurn').mockImplementation(async (c,prompt) => ({
    status:'completed', sessionId:c.sessionId, models:['claude-opus-4-6'], failure:null, usage:{output_tokens:12}, prompt, reportedCostUsd:null, finalText:"Done",usageStatus:"reported",exitCode:0,
  }));
  const result = native.developKatatay(tree, sha, join(store,'target'), join(store,'evidence'),'image','fixture-token',nativeState,options);
  if (mode === 'stop-error') {
    await expect(result).rejects.toThrow(ContainerStopError);
    await expect(result).rejects.toThrow(/^Could not confirm that katatay-test stopped: Error: engine stopped responding$/);
  }
  else {
    expect(await result).toMatchObject({status:'incomplete',tokens:{output_tokens:12}});
    expect(nativeState.failure).toContain('Unconfirmed native plan approval');
  }
  expect(nativeState.recorded).toBeNull();
});

test('classifies a preflight failure before the first turn and redacts the credential in its diagnostic', async () => {
  const {tree, sha} = await trajectory(store);
  const evidence = native.katatayEvidence('preflight');
  vi.spyOn(processTools, 'checked').mockImplementation(async (_command, args) => {
    if (args.includes('claude')) throw new Error('credential fixture-token expired');
    return '';
  });
  const result = await native.developKatatay(tree, sha, join(store,'target'), join(store,'evidence'), 'image', 'fixture-token', evidence,options);
  expect(result).toMatchObject({status:'infrastructure_error', turns:[]});
  expect(evidence.failure).toBe('Error: credential [redacted] expired');
});
