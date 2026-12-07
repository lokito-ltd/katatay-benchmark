import {rm} from 'node:fs/promises';
import {join} from 'node:path';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {register,check} from '../../src/evaluation/private-test.ts';
import * as http from '../../src/evaluation/http.ts';
import {json,tempStore} from '../support/store.ts';

const collect=vi.hoisted(()=>vi.fn<(id:string,run:()=>Promise<void>)=>void>());
vi.mock('vitest',async original=>({...await original<typeof import('vitest')>(),test:collect}));
let store:string;
beforeEach(async()=>{store=await tempStore();collect.mockClear();vi.stubEnv('BENCH_EVIDENCE',store);vi.stubEnv('BENCH_SUBMISSION','/product');});
afterEach(async()=>{vi.restoreAllMocks();vi.unstubAllEnvs();await rm(store,{recursive:true,force:true});});
it.each([['offline','unavailable'],['response','failed'],['broken','unavailable'],['valid','passed']])('records %s at its own boundary',async(mode,status)=>{
  const mock=vi.spyOn(http,'withService').mockImplementation(async(files,assertions)=>{
    expect(files).toBe('/product');
    if(mode==='offline') throw new http.EvaluationUnavailable('engine unavailable');
    await assertions(async()=>({status:mode==='valid'?200:404,body:{}}));
  });
  register('endpoint',1,async()=>({default:mode==='broken'?undefined as never:check(async request=>{expect((await request('GET','/test')).status).toBe(200);})}));
  const execute=collect.mock.calls[0][1];
  if(status==='passed') await execute();else await expect(execute()).rejects.toThrow();
  expect(await json(join(store,'endpoint.json'))).toMatchObject({id:'endpoint',version:1,status});
  expect(mock).toHaveBeenCalledTimes(Number(mode!=='broken'));
});
