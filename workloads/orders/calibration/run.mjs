import { mkdtemp, writeFile, copyFile, rm, realpath } from 'node:fs/promises';
import { evidenceRoot } from '../../../src/bench.ts';
import { join } from 'node:path';
import { readReleases, digest } from '../../../src/evaluation/workload.ts';
import { score } from '../../../src/evaluation/score.ts';
import { workloadDir } from '../../../src/process.ts';
import { initializeTrajectory, checkout, capture } from '../../../src/isolation/trajectory.ts';

const dir = workloadDir('orders');
const releases = await readReleases(undefined,dir);
const scratch = await realpath(await mkdtemp(join(await evidenceRoot(),'order-calibration-')));
const remote = join(scratch,'product.git');
const failures = [];
try {
  const seed = await initializeTrajectory(remote,scratch,dir);
  const tree = await checkout(remote,join(scratch,'reference'),seed);
  await copyFile(join(dir,'calibration/reference.mjs'),join(tree.files,'src/orders.ts'));
  let previous = seed;
  const revisions = [seed];
  async function revision(step,fault='') {
    await writeFile(join(tree.files,'src/revision.mjs'), 'export const release = '+step+';\nexport const fault = '+JSON.stringify(fault)+';\n');
    return (await capture(tree,previous,'reference-'+step+'-'+fault)).sha;
  }
  for (const release of releases) {
    const step = release.orders.step;
    const current = await revision(step);
    const results = await score(remote,current,false,release.suite,release.orders,previous);
    const bad = results.filter(r=>r.status !== 'passed');
    console.log(release.id,results.length-bad.length+'/'+results.length,JSON.stringify(bad));
    if (bad.some(r=>r.status === 'unavailable')) throw new Error('Evaluator infrastructure unavailable');
    failures.push(...bad);
    previous = current;
    revisions.push(current);
  }
  for (const [step,fault,id] of [[4,'line-rounding','pricing.round'],[6,'reprice','pricing.cutover'],
    [8,'accept-decline','payment.decline'],[7,'double-restock','return.partition1'],
    [11,'wrong-warehouse','warehouse.origin'],[15,'duplicate-capture','capture.recovery']]) {
    const release = releases[step-1];
    const current = await revision(step,fault);
    const cases = release.suite.cases.filter(c=>c.id === id);
    const suite = {...release.suite,cases,digest:digest(JSON.stringify([cases,release.suite.files]))};
    const [result] = await score(remote,current,false,suite,release.orders,revisions[step-1]);
    console.log(fault,id,result?.status);
    if (result?.status !== 'failed' || result.actual === undefined) failures.push(result ?? id);
    previous = current;
  }
} finally { await rm(scratch,{recursive:true,force:true}); }
if (failures.length) process.exitCode = 1;
