import { afterEach,expect,test,vi } from 'vitest';
import { EvaluationUnavailable,withService } from '../../src/evaluation/http.ts';
import * as host from '../../src/process.ts';

afterEach(()=>vi.restoreAllMocks());
const ok={code:0,stdout:'',stderr:''};
test('the client shares only the isolated network and sends each request body to the same service',async()=>{
  const run=vi.spyOn(host,'run').mockImplementation(async (_program,args)=>{
    if(args.includes('/client.mjs')) return {...ok,stdout:JSON.stringify(args.at(-1)==='ready'?{}:{status:201,body:{id:'generated'}})};
    return ok;
  });
  await withService('/product',async request=>{
    const response=await request('POST','/orders',{items:[]});
    expect(response).toEqual({status:201,body:{id:'generated'}});
  });
  const calls=run.mock.calls.map(([,args])=>args);
  const name=calls[0][calls[0].indexOf('--name')+1];
  expect(calls[2]).toContain('--network=container:'+name);
  expect(calls[2].filter(s=>s.startsWith('type=bind'))).toEqual([expect.stringMatching(/,dst=\/client.mjs,readonly$/)]);
  expect(calls[4].slice(0,5)).toEqual(['exec',name+'-client','node','/client.mjs','POST']);
  expect(calls[4].slice(-2)).toEqual(['/orders','{"items":[]}']);
  expect(calls.at(-1)).toEqual(['rm','--force','--volumes',name+'-client',name]);
});
test.each(['launch','start','client','readiness','request','cleanup','spawn'] as const)('classifies a Docker failure during %s and cleans up launched containers',async stage=>{
  const index=['launch','start','client','readiness','request','cleanup'].indexOf(stage);
  let call=0;
  const run=vi.spyOn(host,'run').mockImplementation(async()=>{
    if(stage==='spawn') throw Error('docker missing');
    return call++===index?{code:125,stdout:'',stderr:'engine offline'}:{...ok,stdout:'{}'};
  });
  await expect(withService('/product',async request=>{await request('GET','/');})).rejects.toBeInstanceOf(EvaluationUnavailable);
  if(index>0) {
    const cmd=run.mock.calls.at(-1)![1];
    expect(cmd[0]).toBe('rm');
    expect(cmd.length).toBe(index>2?5:4);
  }
});
test('a listening failure reported by the HTTP peer is a submitted service failure',async()=>{
  const run=vi.spyOn(host,'run').mockImplementation(async(_cmd,args)=>({...ok,stdout:args.includes('ready')?'{"error":"service failed to listen"}':''}));
  const assertions=vi.fn();
  const error=await withService('/product',assertions).catch(e=>e);
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(EvaluationUnavailable);
  expect(error.message).toContain('service failed to listen');
  expect(assertions).not.toHaveBeenCalled();
  expect(run.mock.calls.at(-1)![1][0]).toBe('rm');
});
