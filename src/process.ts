import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const workload = fileURLToPath(new URL('../workloads/farewell/', import.meta.url));
export type Workload = 'farewell' | 'orders';
export const workloadDir = (name: Workload) => fileURLToPath(new URL('../workloads/' + name + '/', import.meta.url));
export const nodeImage = 'node:26.12.0-bookworm@sha256:bfb78a64f53d36c691f27dceecc9d4e73b3526411e1cee6fdf8d981d06fb2eb7';

export interface Output { code: number; stdout: string; stderr: string }
export async function run(program: string, args: string[], cwd?: string, env = process.env): Promise<Output> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk });
    child.on('error', reject);
    child.on('close', code => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

export async function checked(program: string, args: string[], cwd?: string, env = process.env) {
  const result = await run(program, args, cwd, env);
  if (result.code !== 0) throw new Error(`${program} exited ${result.code}: ${result.stderr.trim().slice(-2000)}`);
  return result.stdout.trim();
}
