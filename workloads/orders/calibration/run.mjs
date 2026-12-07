import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { evidenceRoot } from '../../../src/bench.ts';
import { initializeTrajectory, checkout, capture } from '../../../src/isolation/trajectory.ts';
import { readReleases } from '../../../src/evaluation/workload.ts';
import { score } from '../../../src/evaluation/score.ts';
import { summarize } from '../../../src/evaluation/scenarios.ts';
import { installReference } from './product.mjs';

const dir = await mkdtemp(join(await evidenceRoot(), 'calibration-'));
const remote = join(dir, 'reference.git');
const seed = await initializeTrajectory(remote, dir);
const tree = await checkout(remote, join(dir, 'checkout'), seed);
const releases = await readReleases();
let sha = seed;
let prior = await score(remote, sha, true, releases[0].suite);
const results = [];
console.log('Calibration evidence:', dir);
async function evaluate(step, fault, expectedFailures) {
  const release = releases[step - 1];
  await installReference(tree.files, step, fault);
  sha = (await capture(tree, sha, release.id + '-' + (fault || 'correct'))).sha;
  const observations = await score(remote, sha, false, release.suite);
  const summary = summarize(observations,prior);
  results.push({step, fault, sha, ...summary});
  await writeFile(join(dir,'results.json'), JSON.stringify(results,null,2)+'\n');
  console.log(release.id, fault || 'correct', summary.active, observations.filter(o=>o.status !== 'passed'));
  assert.equal(summary.status,'scored');
  assert.deepEqual(observations.filter(o=>o.status !== 'passed').map(o=>o.id), expectedFailures);
  return summary;
}
for (const [index,release] of releases.entries()) {
  const summary = await evaluate(index+1,'',[]);
  assert.equal(summary.active.total, [2,4,5][index]);
  assert.deepEqual(summary.newScenarios,{passed:[1,2,1][index],total:[1,2,1][index]});
  prior = summary.scenarios;
}
await evaluate(1,'hardcoded',['draft.retrieve']);
await evaluate(2,'partial',['submit.atomic']);
await evaluate(3,'double',['cancel.stock-once']);
await evaluate(3,'repeat-error',[]);
