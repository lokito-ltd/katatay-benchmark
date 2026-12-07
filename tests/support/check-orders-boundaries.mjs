// Exercise both legal race outcomes and a failed historical setup in isolated processes.
import assert from 'node:assert/strict';
import { mkdtemp, copyFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { evidenceRoot } from '../../src/bench.ts';
import { initializeTrajectory, checkout, capture } from '../../src/isolation/trajectory.ts';
import { readReleases, digest } from '../../src/evaluation/workload.ts';
import { score } from '../../src/evaluation/score.ts';
import { workloadDir } from '../../src/process.ts';

const dir = workloadDir('orders');
const store = await mkdtemp(join(await evidenceRoot(),'order-boundaries-'));
try {
  const releases = await readReleases(undefined,dir);
  const remote = join(store,'product.git');
  const seed = await initializeTrajectory(remote,store,dir);
  const tree = await checkout(remote,join(store,'work'),seed);
  await copyFile(join(dir,'calibration/reference.mjs'),join(tree.files,'src/reference.mjs'));
  await writeFile(join(tree.files,'src/revision.mjs'),'export const release = 14, fault = "";');
  let base = seed;
  async function probe(release,id,previous) {
    const cases = release.suite.cases.filter(c=>c.id === id);
    const suite = {...release.suite,cases,digest:digest(JSON.stringify([cases,release.suite.files]))};
    const [result] = await score(remote,base,false,suite,release.orders,previous);
    return result;
  }
  for (const [id,winners] of [['race.reserve',['A','B']],['race.fulfil',['ship','cancel']]]) {
    for (const winner of winners) {
      // The ordinary calibration races without prescribed ordering. This wrapper
      // uses a completion marker to make each permitted winner reproducible.
      const submit = id === 'race.reserve';
      const wrapper = [
        "import {execute as handle} from './reference.mjs';",
        "import {existsSync,writeFileSync} from 'node:fs';",
        "export async function execute(store,cmd,ctx) {",
        "  const marker = store + '/winner';",
        "  const competing = "+(submit ? "cmd.type === 'submit'" : "['ship','cancel'].includes(cmd.type)")+";",
        "  const first = cmd."+ (submit ? 'order':'type')+" === "+JSON.stringify(winner)+";",
        "  if (competing && !first) while (!existsSync(marker)) await new Promise(r=>setTimeout(r,5));",
        "  const reply = await handle(store,cmd,ctx);",
        "  if (competing && first) writeFileSync(marker,'done');",
        "  return reply;",
        "}",
      ];
      await writeFile(join(tree.files,'src/orders.ts'),wrapper.join('\n'));
      const prior = base;
      base = (await capture(tree,base,'winner-'+winner)).sha;
      const outcome = await probe(releases.find(r=>r.suite.cases.some(c=>c.id === id)),id,prior);
      assert.equal(outcome.status,'passed',JSON.stringify(outcome));
      assert.equal(outcome.actual[5][winners.indexOf(winner)].ok,true);
      console.log(id,winner,'passed');
    }
  }
  const cutover = releases.find(r=>r.suite.cases.some(c=>c.id === 'pricing.cutover'));
  const blocked = await probe(cutover,'pricing.cutover',seed);
  assert.equal(blocked.status,'predecessor_failed',JSON.stringify(blocked));
  console.log('Unusable historical setup recorded separately.');
} finally { await rm(store,{recursive:true,force:true}); }
