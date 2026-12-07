import { randomUUID } from 'node:crypto';
import { readFile, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { capture, checkout } from '../isolation/trajectory.ts';
import { checked, workload } from '../process.ts';
import { sendKatatayTurn, type Channel } from './katatay-channel.ts';
import { eventsAt, type Approval, type NativeEvent } from './katatay-evidence.ts';
import { ContainerStopError, claudeVersion, firstTask, type DeliveryOptions } from './session.ts';

type Tree = Awaited<ReturnType<typeof checkout>>;
const docker = (args: string[]) => checked('docker', args);

export function katatayEvidence(step: string) {
  return { branch: 'run-' + step, version: null as string | null, baseline: null as string | null, approvals: [] as Approval[],
    recorded: null as NativeEvent | null, indexTree: null as string | null, ref: null as string | null,
    events: [] as NativeEvent[], failure: null as string | null };
}

type Evidence = ReturnType<typeof katatayEvidence>;

export async function setupKatatay(tree: Tree, seed: string, step: string, image: string, remote: string, target: string) {
  await docker(['run', '--rm', '--network=none', '--user', `${process.getuid!()}:${process.getgid!()}`,
    '--mount', `type=bind,src=${tree.files},dst=/destination`, image, 'cp', '-R', '/opt/overlay/.', '/destination']);
  const setup = await capture(tree, seed, step + ' governance', undefined, { ref: 'refs/heads/main' });
  await checked('git', ['clone', '--bare', '--no-local', remote, target]);
  return setup.sha;
}

// Only a new native event can trigger a continuation. The referee supplies the repair instructions.
export function nextPrompt(phase: string, events: NativeEvent[], improved: boolean, lastRecordSeq: number | null, previousSeq = 0) {
  if (phase === 'recorded' && improved && lastRecordSeq !== null &&
      events.some(e => e.event === 'recorded' && e.seq > lastRecordSeq)) return 'done';
  if (events.some(e => e.event === 'triaged') && !improved && ['converging', 'verified'].includes(phase)) return 'improve';
  if (phase === 'verified' && improved) {
    if (lastRecordSeq === null || events.some(e => e.seq > lastRecordSeq && ['checks_analysis', 'record_held','verified'].includes(e.event))) return 'record';
  }
  if (['implementing', 'converging', 'declared'].includes(phase) && events.length > previousSeq) return 'continue';
  return 'incomplete';
}

export async function prepareKatatay(exec: (...args: string[]) => Promise<string>, branch: string, baseline: string) {
  const version = await exec('claude', '--version');
  const nativeVersion = await exec('ktty', 'version');
  if (version !== claudeVersion + ' (Claude Code)' || nativeVersion !== 'Katatay 0.3.0\nSchema 1') {
    throw new Error('Participant tool version mismatch');
  }
  await exec('git', 'config', '--global', '--add', 'safe.directory', '/target.git');
  await exec('git', 'config', '--global', '--add', 'safe.directory', '/product');
  await exec('git', 'init', '--quiet', '--initial-branch=' + branch);
  await exec('git', 'remote', 'add', 'origin', '/target.git');
  await exec('git', 'fetch', '--quiet', 'origin', 'main:refs/remotes/origin/main');
  await exec('git', 'reset', '--mixed', baseline);
  const initial = await exec('ktty', 'state', 'show');
  if (!/^phase\s+open$/m.test(initial) || /^WARNING/m.test(initial)) throw new Error('Unclean participant hook configuration: ' + initial);
  return { version, nativeVersion };
}

export async function developKatatay(tree: Tree, baseline: string, target: string, evidenceDir: string,
  image: string, credential: string, evidence: Evidence, options?: DeliveryOptions) {
  const name = options?.container ?? 'katatay-' + randomUUID();
  const user = `${process.getuid!()}:${process.getgid!()}`;
  await docker(['run', '--detach', '--name', name, '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--user', user, '--env', 'HOME=/home/participant', '--tmpfs', '/home/participant:mode=1777',
    '--mount', `type=bind,src=${tree.files},dst=/product`, '--tmpfs', '/product/.git:mode=1777',
    '--volume', '/product/node_modules', '--mount', `type=bind,src=${target},dst=/target.git,readonly`,
    ...(options?.providerFile ? ['--mount', 'type=bind,src=' + options.providerFile + ',dst=/opt/orders/provider.mjs,readonly'] : []),
    '--workdir', '/product', image, 'sleep', 'infinity']);
  const exec = (...args: string[]) => docker(['exec', name, ...args]);
  const id = randomUUID();
  const channel: Channel = { model: options?.model, sessionId: id, container: name, credential, files: tree.files,
    evidence: evidenceDir, approvals: evidence.approvals, baseline, branch: evidence.branch };
  const turns: Awaited<ReturnType<typeof sendKatatayTurn>>[] = [];
  const tokens: Record<string, number> = {};
  let status = 'incomplete';
  let version = '';
  const stop = () => { void docker(['kill', name]).catch(() => {}); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const observed = await prepareKatatay(exec, evidence.branch, baseline);
    version = observed.version;
    evidence.version = observed.nativeVersion;
    const show = () => exec('ktty', 'state', 'show');
    let prompt = options?.task ?? await firstTask();
    let improved = false;
    let lastRecordSeq: number | null = null;
    for (;;) {
      const previousSeq = evidence.events.length;
      await options?.onTurn?.(id, prompt);
      const turn = await sendKatatayTurn(channel, prompt, !turns.length);
      await options?.onTurn?.(id, prompt, turn);
      turns.push(turn);
      evidence.events = await eventsAt(tree.files, evidence.branch);
      for (const [key, count] of Object.entries(turn.usage)) tokens[key] = (tokens[key] ?? 0) + count;
      if (turn.status !== 'completed') {
        status = turn.status;
        evidence.failure = turn.failure ?? 'Claude turn ended with ' + turn.status;
        break;
      }
      const grants = evidence.events.filter(e => e.event === 'plan_approved');
      if (!grants.length || grants.length !== evidence.approvals.length || grants.some((g, i) => g.seq !== evidence.approvals[i].sequence)) {
        throw new Error('Unconfirmed native plan approval');
      }
      const state = await show();
      if (/^branch\s+(\S+)$/m.exec(state)?.[1] !== evidence.branch) throw new Error('Participant branch changed');
      // Native events stay uncommitted until the host publishes this run.
      const warning = state.split('\n').find(line => line.startsWith('WARNING') &&
        !/^WARNING\s+this change has \d+ event\(s\) in the logbook and none are committed yet — deleting them now would leave no trace$/.test(line));
      if (warning) throw new Error(warning);
      const phase = /^phase\s+(\w+)$/m.exec(state)?.[1] ?? 'unknown';
      const next = nextPrompt(phase, evidence.events, improved, lastRecordSeq, previousSeq);
      if (next === 'done') {
        const record = evidence.events.findLast(e => e.event === 'recorded');
        if (!record || !record.payload.treeFingerprint || await exec('git', 'rev-parse', 'HEAD') !== baseline) throw new Error('Unexpected native recorded revision');
        await exec('ktty', 'state', 'verify');
        evidence.indexTree = await exec('git', 'write-tree');
        evidence.recorded = record;
        status = 'completed';
        break;
      }
      if (next === 'incomplete') throw new Error('Native workflow stopped at ' + phase);
      if (next === 'improve') {
        improved = true;
        prompt = options?.improvement ?? (await readFile(join(workload, 'improve.txt'), 'utf8')).trimEnd();
      } else if (next === 'continue') {
        prompt = 'Continue the work requested by Katatay.';
      } else {
        prompt = 'record';
        lastRecordSeq = evidence.events.length;
      }
    }
  } catch (error) {
    if (!turns.length && !(options && String(error).includes('Unclean participant hook configuration'))) status = 'infrastructure_error';
    evidence.failure = String(error).replaceAll(credential, '[redacted]');
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    try { await docker(['rm', '--force', '--volumes', name]); }
    catch (error) { throw new ContainerStopError('Could not confirm that ' + name + ' stopped: ' + error); }
    // Docker can leave the empty tmpfs mountpoint in the bind-mounted directory.
    await rmdir(join(tree.files, '.git')).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
  return { id, turns, tokens, status, version };
}
