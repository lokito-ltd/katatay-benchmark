import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checked, run, workload, type Output } from '../process.ts';

export const model = 'claude-opus-4-6';
export const claudeVersion = '2.1.316';
export class ContainerStopError extends Error {}

export function readTurn(output: Output, sessionId: string) {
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
  else if (models.size !== 1 || !models.has(model)) status = 'model_mismatch';
  const reportedCostUsd = typeof final?.total_cost_usd === 'number' ? final.total_cost_usd : null;
  return { status, sessionId: final?.session_id ?? null, models: [...models], usage, reportedCostUsd, exitCode: output.code };
}

export async function conductSession(send: (id: string, resume: boolean, prompt: string) => Promise<Output>) {
  const id = randomUUID();
  const turns = [];
  for (const file of ['task.txt', 'improve.txt']) {
    const prompt = (await readFile(join(workload, file), 'utf8')).trimEnd();
    try {
      const turn = readTurn(await send(id, turns.length === 1, prompt), id);
      turns.push({ prompt, ...turn });
      if (turn.status !== 'completed') break;
    } catch {
      turns.push({ prompt, sessionId: null, models: [], usage: {}, reportedCostUsd: null, exitCode: null, status: 'interrupted' });
      break;
    }
  }
  const tokens: Record<string, number> = {};
  for (const turn of turns) {
    for (const [key, count] of Object.entries(turn.usage)) tokens[key] = (tokens[key] ?? 0) + count;
  }
  return { id, turns, tokens, status: turns.at(-1)!.status };
}

export async function develop(files: string, credential: string, image: string, engineeringInstructions?: string) {
  const name = 'farewell-' + randomUUID();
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
    return { version, ...await conductSession((id, resume, prompt) => run('docker', [
      'exec', '--env', 'CLAUDE_CODE_OAUTH_TOKEN', name, 'claude', '-p', '--verbose',
      '--output-format', 'stream-json', '--model', model, resume ? '--resume' : '--session-id', id,
      ...(engineeringInstructions === undefined ? [] : ['--append-system-prompt', engineeringInstructions]),
      '--allowedTools', 'Bash,Edit,Write,Read,Glob,Grep', '--', prompt,
    ], undefined, { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: credential })) };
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
