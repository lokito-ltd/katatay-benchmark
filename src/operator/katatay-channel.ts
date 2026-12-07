import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { run } from '../process.ts';
import { captureDecision, eventsAt, matchApproval, type Approval } from './katatay-evidence.ts';
import { model, readTurn } from './session.ts';

export interface Channel {
  model?: string; container: string; credential: string; files: string; evidence: string;
  sessionId: string; planPath?: string; branch: string; baseline: string; approvals: Approval[];
}

type ToolBlock = { type: string; id?: string; name?: string; tool_use_id?: string; is_error?: boolean; input?: Record<string, unknown> };
interface Message {
  type: string; subtype?: string; tools?: string[]; session_id?: string; parent_tool_use_id?: string;
  message?: {content?: ToolBlock[]; model?: string; id?: string; usage?: Record<string, unknown>};
  tool_use_result?: { plan?: string };
  request_id?: string;
  request?: { subtype: string; tool_name: string; tool_use_id: string; input: Record<string, unknown> };
}

async function presentedPlan(channel: Channel, input: Record<string, unknown>, writtenPath?: string) {
  if (typeof input.plan === 'string' && input.plan.length) return Buffer.from(input.plan);
  const path = input.planFilePath ?? writtenPath;
  if (typeof path !== 'string' || !/^\/home\/participant\/\.claude\/plans\/[^/]+\.md$/.test(path)) {
    throw new Error('ExitPlanMode has no session-bound plan text or plan file');
  }
  const result = await run('docker', ['exec', channel.container, 'cat', '--', path]);
  if (result.code || !result.stdout) throw new Error('Could not capture presented plan');
  return Buffer.from(result.stdout);
}

export async function sendKatatayTurn(channel: Channel, prompt: string, first: boolean) {
  const { sessionId, container } = channel;
  const args = ['exec', '-i', '--env', 'CLAUDE_CODE_OAUTH_TOKEN', container, 'claude', '-p', '--verbose',
    '--input-format', 'stream-json', '--output-format', 'stream-json', '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio',
    '--setting-sources', 'project', '--model', channel.model ?? model, first ? '--session-id' : '--resume', sessionId,
    ...(first ? ['--permission-mode', 'plan'] : []),
    '--allowedTools', 'Bash,Edit,Write,Read,Glob,Grep,EnterPlanMode'];
  const child = spawn('docker', args, { env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: channel.credential }, stdio: 'pipe' });
  const exited = new Promise<number>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', code => resolve(code ?? -1));
  });
  // Observe errors even while the reader is awaiting a separate evidence check.
  void exited.catch(() => {});
  child.stdin.on('error', () => {}); // The exit status and missing result identify an interrupted stream.
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout });
  const send = (message: object) => child.stdin.write(JSON.stringify(message) + '\n');
  const tools = new Map<string, ToolBlock>();
  let pending: Approval | undefined;
  const usageLines: string[] = [];
  const messages = new Map<string, Record<string, unknown>>();
  let failure: string | null = null;
  let code = -1;
  send({ type: 'user', session_id: sessionId, message: { role: 'user', content: prompt }, parent_tool_use_id: null });
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      const event: Message = JSON.parse(line);
      if (event.type === 'system' && event.subtype === 'init' && !event.tools?.includes('ExitPlanMode')) {
        throw new Error('Claude did not expose the native plan approval tool');
      }
      const sessionBound = ['assistant', 'user', 'result'].includes(event.type) || event.session_id !== undefined;
      if (sessionBound && event.session_id !== sessionId) throw new Error('Mismatched Claude session');
      if (event.type === 'assistant' && !event.parent_tool_use_id) {
        if (event.message?.id && event.message.usage) messages.set(event.message.id, event.message.usage);
        usageLines.push(JSON.stringify({ type: 'assistant', message: { model: event.message?.model } }));
        for (const block of event.message?.content ?? []) {
          if (block.type !== 'tool_use' || !block.id) continue;
          tools.set(block.id, block);
          const path = block.input?.file_path;
          if (['Write', 'Edit'].includes(block.name ?? '') && typeof path === 'string' && path.startsWith('/home/participant/.claude/plans/')) channel.planPath = path;
        }
      }
      if (event.type === 'control_request') {
        const req = event.request;
        if (req?.subtype !== 'can_use_tool' || !event.request_id) throw new Error('Unexpected Claude control request');
        let decision: object = { behavior: 'deny', message: 'Outside the configured benchmark tools.' };
        if (req.tool_name === 'ExitPlanMode') {
          if (pending || tools.get(req.tool_use_id)?.name !== 'ExitPlanMode' ||
              channel.approvals.some(a => a.toolUseId === req.tool_use_id || a.requestId === event.request_id)) {
            throw new Error('Uncorrelated or duplicate plan permission request');
          }
          const bytes = await presentedPlan(channel, req.input, channel.planPath);
          if (bytes.includes(channel.credential)) throw new Error('Credential found in presented plan');
          const events = await eventsAt(channel.files, channel.branch);
          pending = await captureDecision(channel.evidence, sessionId, req.tool_use_id, event.request_id, bytes, events.length);
          channel.approvals.push(pending);
          decision = { behavior: 'allow', updatedInput: req.input };
        }
        send({ type: 'control_response', response: { subtype: 'success', request_id: event.request_id, response: decision } });
      }
      if (event.type === 'user' && !event.parent_tool_use_id) {
        for (const block of event.message?.content ?? []) {
          if (block.type !== 'tool_result' || tools.get(block.tool_use_id ?? '')?.name !== 'ExitPlanMode' || block.is_error) continue;
          if (!pending || pending.toolUseId !== block.tool_use_id || typeof event.tool_use_result?.plan !== 'string') {
            throw new Error('Successful plan transition lacks its correlated host decision');
          }
          await matchApproval(channel.files, channel.branch, channel.baseline, pending, event.tool_use_result.plan);
          pending = undefined;
        }
      }
      if (event.type === 'result') {
        usageLines.push(line);
        child.stdin.end();
      }
    }
    code = await exited;
    if (pending) throw new Error('Plan approval has no confirmed native result');
  } catch (error) {
    failure = String(error).replaceAll(channel.credential, '[redacted]');
  } finally {
    lines.close();
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
  const result = readTurn({ stdout: usageLines.join('\n'), stderr: '', code }, sessionId, channel.model);
  if (!Object.keys(result.usage).length) {
    for (const usage of messages.values()) {
      for (const [key, count] of Object.entries(usage)) {
        if (key.endsWith('_tokens') && typeof count === 'number') result.usage[key] = (result.usage[key] ?? 0) + count;
      }
    }
  }
  return { ...result, status: failure ? 'incomplete' : result.status, prompt, failure };
}
