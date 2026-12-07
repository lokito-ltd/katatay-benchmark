import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import ts from 'typescript';
import { workload } from '../process.ts';

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export interface PrivateCase {
  id: string; filename: string; version: number; seed: boolean; source: string; digest: string;
}
export interface Suite {
  cases: PrivateCase[];
  files: Record<string, string>;
  digest: string;
}
export interface OrdersRelease { step: number; provider: string; previousProvider: string }
export interface Release { review?: string; orders?: OrdersRelease; id: string; task: string; suite: Suite }

const runtimeRoot = new URL('../../', import.meta.url);
const runtimeFiles = ['src/process.ts', 'src/evaluation/product-call.ts', 'src/evaluation/private-test.ts',
  'src/evaluation/order-call.ts', 'src/evaluation/caller.mjs', 'src/evaluation/private.config.mts'];

// Read declarations without executing test code in the credential-bearing scheduler.
function metadata(source: string, filename: string) {
  let version = 1;
  let seed = false;
  const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest);
  for (const node of ast.statements) {
    if (!ts.isVariableStatement(node) || !node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const field of node.declarationList.declarations) {
      const name = field.name.getText(ast);
      if (name === 'version') {
        version = Number(field.initializer?.getText(ast));
        if (!Number.isSafeInteger(version) || version < 1) throw new Error('Invalid test version in ' + filename);
      }
      if (name === 'seed') {
        const kind = field.initializer?.kind;
        if (kind !== ts.SyntaxKind.TrueKeyword && kind !== ts.SyntaxKind.FalseKeyword) throw new Error('Invalid seed flag in ' + filename);
        seed = kind === ts.SyntaxKind.TrueKeyword;
      }
    }
  }
  return { version, seed };
}

async function readHelpers(dir: string) {
  const files: Record<string, string> = {};
  for (const name of runtimeFiles) files[name] = await readFile(new URL(name, runtimeRoot), 'utf8');
  const entries = await readdir(dir, { withFileTypes: true });
  if (entries.some(entry => entry.name === 'helpers' && entry.isDirectory())) {
    const helpers = join(dir, 'helpers');
    for (const name of (await readdir(helpers, { recursive: true })).sort()) {
      if (name.endsWith('.ts')) files['helpers/' + name] = await readFile(join(helpers, name), 'utf8');
    }
  }
  return files;
}

export function validateSuite(suite: Suite) {
  if (!suite || suite.digest !== digest(JSON.stringify([suite.cases, suite.files]))) throw new Error('Frozen suite digest mismatch');
}

export async function readReleases(count: number | undefined, dir = workload): Promise<Release[]> {
  const steps = join(dir, 'steps');
  const ordered = (await readdir(steps, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => {
    const match = /^(\d+)_[a-zA-Z0-9_-]+$/.exec(entry.name);
    if (!match || !Number.isSafeInteger(Number(match[1])) || Number(match[1]) < 1) throw new Error('Invalid step folder: ' + entry.name);
    return { name: entry.name, order: Number(match[1]) };
  }).sort((a, b) => a.order - b.order);
  count ??= ordered.length;
  if (!Number.isSafeInteger(count) || count < 1 || count > ordered.length) throw new Error('Invalid step count: ' + count);
  if (new Set(ordered.map(step => step.order)).size !== ordered.length) throw new Error('Duplicate step order');
  const sharedFiles = await readHelpers(dir);
  const releases: Release[] = [];
  for (const step of ordered.slice(0, count)) {
    const folder = join(steps, step.name);
    const { id, prompt, provider, review } = JSON.parse(await readFile(join(folder, 'prompt.json'), 'utf8'));
    if (typeof id !== 'string' || !id.trim() || releases.some(r => r.id === id) || typeof prompt !== 'string' || !prompt.trim()) {
      throw new Error('Invalid or duplicate release in ' + step.name);
    }
    const cases: PrivateCase[] = [];
    for (const entry of (await readdir(join(folder, 'tests'), { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name, 'en'))) {
      if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
      const filename = entry.name;
      const caseId = filename.replace(/(?:\.test)?\.ts$/, '');
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(caseId) || cases.some(c => c.id === caseId)) throw new Error('Invalid or duplicate test identity: ' + filename);
      const source = await readFile(join(folder, 'tests', filename), 'utf8');
      cases.push({ id: caseId, filename, ...metadata(source, filename), source, digest: digest(source) });
    }
    if (!cases.length) throw new Error('Empty private suite in ' + step.name);
    if (review !== undefined && (typeof review !== 'string' || !review.trim())) throw new Error('Invalid review in ' + folder);
    const files = { ...sharedFiles };
    let orders: OrdersRelease | undefined;
    if (provider !== undefined) {
      if (typeof provider !== 'string' || !/^[a-zA-Z0-9_-]+\.mjs$/.test(provider)) throw new Error('Invalid provider in ' + folder);
      const current = await readFile(join(dir, 'providers', provider), 'utf8');
      orders = { step: step.order, provider: current, previousProvider: releases.at(-1)?.orders?.provider ?? current };
      files['src/evaluation/orders-runtime/scenario.mjs'] ??= await readFile(new URL('src/evaluation/order-scenario.mjs', runtimeRoot),'utf8');
      files['src/evaluation/orders-runtime/driver.mjs'] ??= await readFile(join(dir,'seed/runtime/driver.mjs'),'utf8');
    }
    releases.push({ id, task: prompt, ...(review && {review}), ...(orders && {orders}), suite: { files, cases, digest: digest(JSON.stringify([cases, files])) } });
  }
  return releases;
}
