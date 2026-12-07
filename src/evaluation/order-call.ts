import { fileURLToPath } from 'node:url';
import { nodeImage, run } from '../process.ts';

export function orderCall(trace: unknown) {
  const runtime = fileURLToPath(new URL('./orders-runtime', import.meta.url));
  return run('docker', ['run', '--rm', '--network=none', '--read-only', '--pids-limit=64',
    '--cap-drop=ALL', '--cap-add=SETUID', '--cap-add=SETGID', '--cap-add=KILL', '--security-opt=no-new-privileges',
    '--tmpfs', '/tmp:mode=1777', '--mount', 'type=bind,src=' + process.env.FAREWELL_FILES + ',dst=/product,readonly',
    '--mount', 'type=bind,src=' + process.env.ORDER_PREVIOUS + ',dst=/previous,readonly',
    '--mount', 'type=bind,src=' + runtime + ',dst=/runtime,readonly', '--env', 'ORDER_STEP=' + process.env.ORDER_STEP,
    nodeImage, 'node', '/runtime/scenario.mjs', JSON.stringify(trace)]);
}
