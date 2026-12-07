import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { dependencyImage, InvalidSubmission } from '../../src/evaluation/dependencies.ts';
import { score } from '../../src/evaluation/score.ts';
import { measureParticipant, pendingMeasurements } from '../../src/evaluation/participant.ts';
import * as host from '../../src/process.ts';
import { trajectory } from '../support/store.ts';

let dir: string;
const canary = 'local-credential-for-build-regression';
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(),'http-build-'));
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN',canary);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir,{recursive:true,force:true});
});

test.each(['scoring','measurement'])('%s strips the Claude credential before spawning its dependency build',async path=>{
  const { remote, sha } = await trajectory(dir);
  const checked = host.checked;
  const captured: string[] = [];
  vi.spyOn(host,'checked').mockImplementation(async (command,args,cwd,env)=>{
    if(command !== 'docker') return checked(command,args,cwd,env);
    const environment = env ?? process.env;
    const context = args.at(-1)!;
    expect(environment).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN');
    expect(args.join(' ')).not.toContain(canary);
    const names = (await readdir(context)).sort();
    expect(names).toEqual(['Dockerfile','package-lock.json','package.json']);
    for(const name of names) expect(await readFile(join(context,name),'utf8')).not.toContain(canary);
    expect(await readFile(join(context,'Dockerfile'),'utf8')).toContain('npm ci --ignore-scripts');
    captured.push(context);
    throw Error('test engine unavailable');
  });
  if(path === 'scoring') {
    const result = await score(remote,sha,true);
    expect(result).toEqual([{id:'example.retrieve',version:1,status:'unavailable',reason:'Error: test engine unavailable'}]);
  } else {
    const result = pendingMeasurements();
    await measureParticipant(remote,sha,sha,join(dir,'raw'),result,async()=>{});
    expect(result.infrastructureErrors).toEqual(['Error: test engine unavailable']);
  }
  expect(captured).toHaveLength(1);
  expect(process.env.CLAUDE_CODE_OAUTH_TOKEN).toBe(canary);
});

test('an unlocked manifest installs dependencies with lifecycle scripts disabled',async()=>{
  await writeFile(join(dir,'package.json'),'{}');
  const context=join(dir,'context');
  vi.spyOn(host,'checked').mockResolvedValue('image-id');
  expect(await dependencyImage(dir,context)).toBe('image-id');
  expect(await readFile(join(context,'Dockerfile'),'utf8')).toContain('npm install --ignore-scripts');
});
test('rejects missing, malformed and non-regular submitted manifests before Docker',async()=>{
  const checked=vi.spyOn(host,'checked');
  await expect(dependencyImage(dir,join(dir,'missing'))).rejects.toBeInstanceOf(InvalidSubmission);
  await writeFile(join(dir,'package.json'),'{');
  await expect(dependencyImage(dir,join(dir,'invalid'))).rejects.toBeInstanceOf(InvalidSubmission);
  await writeFile(join(dir,'package.json'),'{}');
  await symlink('package.json',join(dir,'package-lock.json'));
  await expect(dependencyImage(dir,join(dir,'link'))).rejects.toThrow('Cannot prepare dependency manifest');
  expect(checked).not.toHaveBeenCalled();
});

test('preserves a filesystem error while locating the dependency manifest', async () => {
  const invalidWorkspace = join(dir, 'workspace');
  await writeFile(invalidWorkspace, '');
  const checked = vi.spyOn(host, 'checked');
  await expect(dependencyImage(invalidWorkspace, join(dir, 'context'))).rejects.toMatchObject({code:'ENOTDIR'});
  expect(checked).not.toHaveBeenCalled();
});
