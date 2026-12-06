import { join } from 'node:path';
import { nodeImage, root, run } from '../process.ts';

export async function callProduct(files: string, scenario: {fn: string; args: unknown[]}) {
  return run('docker', ['run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--user', 'node', '--workdir', '/product',
    '--mount', `type=bind,src=${files},dst=/product,readonly`,
    '--mount', `type=bind,src=${join(root, 'src/evaluation/caller.mjs')},dst=/caller.mjs,readonly`,
    nodeImage, 'node', '/caller.mjs', scenario.fn, JSON.stringify(scenario.args)]);
}
