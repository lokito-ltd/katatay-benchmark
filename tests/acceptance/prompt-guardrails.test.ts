import { createHash } from 'node:crypto';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { main } from '../../src/bench.ts';
import { checked, root, workload } from '../../src/process.ts';
import { installDockerFixture, json, tempStore } from '../support/store.ts';

const instructionPath = 'workloads/farewell/guardrails/engineering-instructions-v1.md';
const stores: string[] = [];

async function runPilot(workflow: string) {
  const store = await tempStore();
  stores.push(store);
  const bin = await installDockerFixture(store);
  expect(await main(['--workflow', workflow, '--workload', 'farewell'])).toBe(0);
  const [id] = await readdir(join(store, 'runs'));
  const dir = join(store, 'runs', id);
  const report = await json(join(dir, 'result.json'));
  expect(report).toMatchObject({ runId: id, workflow, completion: 'completed', errors: [] });
  const calls: string[][] = (await readFile(join(bin, 'calls'), 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line));
  const turns = calls.filter(call => call[0] === 'exec' && call.includes('-p'));
  expect(turns).toHaveLength(2);
  return { store, dir, report, turns, fixturePath: process.env.PATH };
}

async function runBothPilots() {
  const vanilla = await runPilot('vanilla');
  const guardrails = await runPilot('prompt-guardrails');
  return { vanilla, guardrails };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(stores.splice(0).map(store => rm(store, { recursive: true, force: true })));
});

test('Both workflows start from the same product revision and receive the same two operator messages in one session per run. [AC0005.1]', async () => {
  const { vanilla, guardrails } = await runBothPilots();
  const seed = (await readFile(join(workload, 'seed.sha'), 'utf8')).trim();
  const prompts = [(await json(join(workload, 'steps/01_add_farewell/prompt.json'))).prompt,
    (await readFile(join(workload, 'improve.txt'), 'utf8')).trimEnd()];
  expect(guardrails.report.session.id).not.toBe(vanilla.report.session.id);
  expect(guardrails.report.remote).not.toBe(vanilla.report.remote);
  for (const { report, turns } of [vanilla, guardrails]) {
    expect(report.startingSha).toBe(seed);
    for (const [i, call] of turns.entries()) {
      const sessionFlag = i === 0 ? '--session-id' : '--resume';
      expect(call).toContain(sessionFlag);
      expect(call[call.indexOf(sessionFlag) + 1]).toBe(report.session.id);
      expect(call.slice(-2)).toEqual(['--', prompts[i]]);
      expect(report.session.turns[i]).toMatchObject({ sessionId: report.session.id, prompt: prompts[i] });
    }
  }
}, 30000);

test('Only the prompt-guardrails participant receives the versioned engineering instructions on both turns. [AC0005.2]', async () => {
  const { vanilla, guardrails } = await runBothPilots();
  const instructions = await readFile(join(root, instructionPath), 'utf8');
  expect(instructions.trim()).not.toBe('');
  expect(guardrails.report.developmentImage).toBe(vanilla.report.developmentImage);
  for (const [i, guarded] of guardrails.turns.entries()) {
    const plain = vanilla.turns[i]!;
    const sessionFlag = i === 0 ? '--session-id' : '--resume';
    const options = ['claude', '-p', '--verbose', '--output-format', 'stream-json', '--model', 'claude-opus-4-6', sessionFlag];
    const tail = ['--allowedTools', 'Bash,Edit,Write,Read,Glob,Grep', '--', vanilla.report.session.turns[i].prompt];
    expect(plain.slice(plain.indexOf('claude'))).toEqual([...options, vanilla.report.session.id, ...tail]);
    expect(guarded.slice(guarded.indexOf('claude'))).toEqual([
      ...options, guardrails.report.session.id, '--append-system-prompt', instructions, ...tail,
    ]);
  }
  for (const { report } of [vanilla, guardrails]) {
    const changed = await checked('git', ['--git-dir', report.remote, 'diff', '--name-only', report.startingSha, report.snapshot.sha]);
    expect(changed).toBe('src/greeting.ts');
  }
}, 30000);

test('The guardrails scorecard identifies the exact engineering instructions supplied to the participant. [AC0005.3]', async () => {
  const guardrails = await runPilot('prompt-guardrails');
  const bytes = await readFile(join(root, instructionPath));
  expect(guardrails.report.engineeringInstructions).toEqual({
    path: instructionPath, sha256: createHash('sha256').update(bytes).digest('hex'), text: bytes.toString('utf8'),
  });
  for (const call of guardrails.turns) {
    expect(call).toContain('--append-system-prompt');
    expect(call[call.indexOf('--append-system-prompt') + 1]).toBe(guardrails.report.engineeringInstructions.text);
  }
}, 30000);

test('Captured revisions from either workflow can be scored and replayed with the same behavioural and participant measurements. [AC0005.4]', async () => {
  const { vanilla, guardrails } = await runBothPilots();
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  expect(guardrails.report.pins).toEqual(vanilla.report.pins);
  for (const { store, dir, report, fixturePath } of [vanilla, guardrails]) {
    vi.stubEnv('FAREWELL_STORE', store);
    vi.stubEnv('PATH', fixturePath);
    const original = await readFile(join(dir, 'result.json'));
    const { suite, coverage, mutation } = vanilla.report.participant;
    expect(report.evaluation).toEqual(vanilla.report.evaluation);
    expect(report.evaluation.active).toEqual({ passed: 5, total: 5 });
    expect(report.participant).toMatchObject({ suite, coverage, mutation, infrastructureErrors: [] });
    expect(await main(['--replay', report.runId])).toBe(0);
    const [file] = (await readdir(dir)).filter(name => /^replay-.+\.json$/.test(name));
    expect(await json(join(dir, file))).toMatchObject({
      workflow: report.workflow, engineeringInstructions: report.engineeringInstructions,
      submittedSha: report.snapshot.sha, evaluation: report.evaluation, participant: { suite, coverage, mutation },
    });
    expect(await readFile(join(dir, 'result.json'))).toEqual(original);
  }
}, 30000);
