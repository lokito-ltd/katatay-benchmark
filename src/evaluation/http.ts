import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { nodeImage, run } from '../process.ts';

export class EvaluationUnavailable extends Error {}
export interface Reply { status: number; body: unknown }
export type Request = (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<Reply>;

const restrictions = ['--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--user', 'node', '--pids-limit=128'];
const client = fileURLToPath(new URL('./http-client.mjs', import.meta.url));

async function docker(args: string[]) {
  try { return await run('docker', args); }
  catch (error) { throw new EvaluationUnavailable(String(error)); }
}

export async function withService(files: string, assertions: (request: Request) => Promise<void>) {
  const name = 'http-product-' + randomUUID();
  const peer = name + '-client';
  const launch = await docker(['run', '--detach', '--name', name, '--network=none', ...restrictions,
    '--tmpfs', '/tmp:exec,mode=1777', '--env', 'HOME=/tmp', '--env', 'PORT=3000',
    '--mount', 'type=bind,src=' + files + ',dst=/submission,readonly', process.env.BENCH_PRODUCT_IMAGE!, 'sleep', 'infinity']);
  if (launch.code) throw new EvaluationUnavailable(launch.stderr);
  let peerStarted = false;
  try {
    const start = await docker(['exec', '-d', name, 'sh', '-ec',
      'mkdir /tmp/product && cp -R /submission/. /tmp/product/ && cd /tmp/product && if [ ! -d node_modules ]; then ln -s /opt/dependencies/node_modules node_modules; fi && exec npm start >/tmp/service.log 2>&1']);
    if (start.code) throw new EvaluationUnavailable(start.stderr);
    const connect = await docker(['run', '--detach', '--name', peer, '--network=container:' + name, ...restrictions,
      '--mount', 'type=bind,src=' + client + ',dst=/client.mjs,readonly', nodeImage, 'sleep', 'infinity']);
    if (connect.code) throw new EvaluationUnavailable(connect.stderr);
    peerStarted = true;
    async function exchange(args: string[]) {
      const output = await docker(['exec', peer, 'node', '/client.mjs', ...args]);
      if (output.code) throw new EvaluationUnavailable(output.stderr || 'HTTP client infrastructure unavailable');
      const reply = JSON.parse(output.stdout);
      if (reply.error) throw new Error(reply.error);
      return reply;
    }
    await exchange(['ready']);
    await assertions((method, path, body) => exchange([method, path, JSON.stringify(body ?? null)]));
  } finally {
    const removed = await docker(['rm', '--force', '--volumes', ...(peerStarted ? [peer] : []), name]);
    if (removed.code) throw new EvaluationUnavailable(removed.stderr);
  }
}
