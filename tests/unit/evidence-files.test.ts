import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { readReleases } from '../../src/evaluation/workload.ts';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { evidenceRoot, replay } from '../../src/bench.ts';
import * as evaluator from '../../src/evaluation/score.ts';
import * as host from '../../src/process.ts';
import { provenance } from '../../src/run-evidence.ts';
import { json, tempStore } from '../support/store.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomUUID: vi.fn(crypto.randomUUID) };
});

const id = '653503fa-abd5-4e6d-9224-b7148071ac52';
let store: string;
let runDir: string;

beforeEach(async () => {
  store = await realpath(await tempStore());
  runDir = join(store, 'runs', id);
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, 'result.json'), JSON.stringify({
    runId: id, startingSha: 'fixture-base', remote: join(store, 'trajectory.git'), release: (await readReleases(1))[0], previousCases: [], snapshot: { sha: 'fixture-sha' }, baseline: [],
  }));
  vi.spyOn(evaluator, 'score').mockResolvedValue([]);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.mocked(randomUUID).mockClear();
  await rm(store, { recursive: true, force: true });
});

test('a replay temporary-file collision preserves both the temporary bytes and the previous report', async () => {
  const replayId = '899acaf3-7528-4fc0-b885-88181130f8a2';
  const writeId = '5851649d-e89b-4cc9-becf-69c539371d99';
  const report = join(runDir, 'replay-' + replayId + '.json');
  const temporary = report + '.' + writeId;
  await writeFile(report, 'previous report');
  await writeFile(temporary, 'concurrent writer');
  vi.mocked(randomUUID).mockReturnValueOnce(replayId).mockReturnValueOnce(writeId);

  await expect(replay(store, id)).rejects.toMatchObject({ code: 'EEXIST' });
  expect(await readFile(temporary, 'utf8')).toBe('concurrent writer');
  expect(await readFile(report, 'utf8')).toBe('previous report');
});

test('the source digest includes named file bytes independently of Git listing order', async () => {
  const checkout = join(store, 'benchmark');
  await mkdir(join(checkout, 'src'), { recursive: true });
  const git = (...args: string[]) => host.checked('git', ['-c', 'core.hooksPath=/dev/null', ...args], checkout);
  await git('init', '--quiet');
  await writeFile(join(checkout, 'src/a file.ts'), 'first');
  await git('add', 'src/a file.ts');
  await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'initial');
  await writeFile(join(checkout, 'src/z.ts'), 'second');
  vi.spyOn(host, 'root', 'get').mockReturnValue(checkout);

  const firstFileDigest = createHash('sha256').update('first').digest();
  const secondFileDigest = createHash('sha256').update('second').digest();
  const expected = createHash('sha256')
    .update('src/a file.ts\0').update(firstFileDigest)
    .update('src/z.ts\0').update(secondFileDigest).digest('hex');
  const firstOrder = await git('ls-files', '-co', '--exclude-standard', '-z');
  await replay(store, id);
  await git('add', 'src/z.ts');
  expect(await git('ls-files', '-co', '--exclude-standard', '-z')).not.toBe(firstOrder);
  await replay(store, id);

  const reports = (await readdir(runDir)).filter(name => name.startsWith('replay-') && name.endsWith('.json'));
  expect(reports).toHaveLength(2);
  for (const name of reports) {
    expect((await json(join(runDir, name))).benchmark.sourceDigest).toBe(expected);
  }
});

test('resolves only the missing suffix when choosing a store through an external symlink', async () => {
  const parent = join(store, 'parent');
  // Choose a checkout name that also occurs at the start of the absolute symlink path.
  const checkout = join(parent, store.split(sep)[1]);
  await mkdir(checkout, { recursive: true });
  vi.spyOn(host, 'root', 'get').mockReturnValue(checkout);
  const alias = join(store, 'alias');
  await symlink(parent, alias);
  vi.stubEnv('FAREWELL_STORE', join(alias, 'missing', 'evidence'));

  expect(await evidenceRoot()).toBe(join(parent, 'missing', 'evidence'));
  expect(await readdir(checkout)).toEqual([]);
});

test('provenance tolerates a removed source but reports other filesystem failures', async () => {
  vi.spyOn(host, 'root', 'get').mockReturnValue(store);
  const listing = vi.spyOn(host, 'checked');
  listing.mockResolvedValueOnce('head').mockResolvedValueOnce('removed.ts');
  expect(await provenance()).toEqual({ sha: 'head', sourceDigest: createHash('sha256').digest('hex') });
  listing.mockResolvedValueOnce('head').mockResolvedValueOnce('runs');
  await expect(provenance()).rejects.toMatchObject({ code: 'EISDIR' });
});
