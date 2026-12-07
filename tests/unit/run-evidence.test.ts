import {expect,test} from 'vitest';
import {newReport} from '../../src/run-evidence.ts';
test('a pre-dispatch scorecard distinguishes missing measurements and captures from measured zeros',async()=>{
  const report=await newReport('run','step','trajectory','vanilla','remote',false);
  expect(report).toMatchObject({credentialAvailable:false,stepId:'step',runId:'run',workload:'orders',deliveryMs:null,
    session:null,snapshot:{status:'unavailable',sha:null},evaluation:null,participant:{mutation:{status:'unavailable'}}});
});
