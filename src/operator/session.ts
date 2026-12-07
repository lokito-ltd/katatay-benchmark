import { randomUUID } from 'node:crypto';
import { checked, type Output } from '../process.ts';

import { sendKatatayTurn, type Channel } from './katatay-channel.ts';
import { plainQuestions } from './clarification.ts';

export const model = 'claude-opus-5-5';
export function isModelId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
export const claudeVersion = '2.1.316';
export class ContainerStopError extends Error {}

export function readTurn(output: Output, sessionId: string, expectedModel: string = model) {
  const models = new Set<string>();
  let final;
  for (const line of output.stdout.split('\n')) {
    if (!line.trim()) continue;
    const event = JSON.parse(line);
    if (event.type === 'assistant' && !event.parent_tool_use_id && event.message?.model !== '<synthetic>') {
      if (typeof event.message?.model === 'string') models.add(event.message.model);
    }
    if (event.type === 'result') final = event;
  }
  const usage: Record<string, number> = {};
  for (const [key, value] of Object.entries(final?.usage ?? {})) {
    if (key.endsWith('_tokens') && typeof value === 'number') usage[key] = value;
  }
  let status = 'completed';
  if (output.code !== 0 || final?.is_error || final?.subtype !== 'success') status = 'incomplete';
  else if (final.session_id !== sessionId) status = 'session_mismatch';
  else if (models.size !== 1 || !models.has(expectedModel)) status = 'model_mismatch';
  const reportedCostUsd = typeof final?.total_cost_usd === 'number' ? final.total_cost_usd : null;
  return { status, sessionId: final?.session_id ?? null, models: [...models], usage, reportedCostUsd, usageStatus: Object.keys(usage).length ? 'reported' : 'unavailable', exitCode: output.code as number | null };
}

export type Purpose = 'product' | 'clarification' | 'post-triage-improvement' | 'native-continuation' | 'record';
export interface Interaction {
  kind: string;
  session: string;
  sender: 'operator' | 'participant';
  content: unknown;
  turn: number;
}
export interface DeliveryOptions {
  model: string;
  task: string;
  improvement: string;
  container: string;
  onTurn: (session: string, prompt: string, purpose: Purpose, result?: ReturnType<typeof readTurn>) => Promise<void>;
  onEvent: (event: Interaction) => Promise<void>;
}

export async function participantTurn(channel: Channel, initial: string, purpose: Purpose,
  turns: Awaited<ReturnType<typeof sendKatatayTurn>>[], options: DeliveryOptions) {
  let prompt = initial;
  for (;;) {
    channel.turn = turns.length + 1;
    await options.onTurn(channel.sessionId, prompt, purpose);
    const turn = await sendKatatayTurn(channel, prompt, turns.length === 0);
    await options.onTurn(channel.sessionId, prompt, purpose, turn);
    turns.push(turn);
    if (turn.status !== 'completed') return turn;
    const selections = plainQuestions(turn.finalText);
    if (!selections.length) return turn;
    await options.onEvent({session: channel.sessionId, turn: channel.turn, sender:'participant',
      kind:'clarification-request', content:selections});
    purpose = 'clarification';
    prompt = selections.map(s => s.answer).join('\n');
  }
}

export async function develop(files: string, credential: string, image: string, engineeringInstructions: string | undefined, options: DeliveryOptions) {
  const name = options.container;
  const user = `${process.getuid!()}:${process.getgid!()}`;
  const docker = (args: string[]) => checked('docker', args);
  await docker(['run', '--detach', '--name', name, '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--user', user, '--env', 'HOME=/home/participant', '--tmpfs', '/home/participant:mode=1777',
    '--mount', `type=bind,source=${files},target=/product`, '--volume', '/product/node_modules',
    '--workdir', '/product', image, 'sleep', 'infinity']);
  const stop = () => { void docker(['kill', name]).catch(() => {}) };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const version = await docker(['exec', name, 'claude', '--version']);
    if (version !== claudeVersion + ' (Claude Code)') throw new Error('Claude Code version mismatch');
    const id = randomUUID();
    const channel: Channel = { sessionId:id, container:name, credential, model:options.model,
      onEvent:options.onEvent, native:false, files, evidence:'', branch:'', baseline:'', approvals:[] };
    const turns: Awaited<ReturnType<typeof sendKatatayTurn>>[] = [];
    const prompt = engineeringInstructions ? options.task + '\n\n' + engineeringInstructions : options.task;
    const last = await participantTurn(channel, prompt, 'product', turns, options);
    const tokens: Record<string,number> = {};
    for (const turn of turns) for (const [key,count] of Object.entries(turn.usage)) tokens[key] = (tokens[key] ?? 0) + count;
    return { id, version, turns, tokens, status:last.status };
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    try {
      await docker(['rm', '--force', '--volumes', name]);
    } catch (error) {
      throw new ContainerStopError(`Could not confirm that ${name} stopped: ${error}`);
    }
  }
}
