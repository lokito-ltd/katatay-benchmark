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
const additions = [
  ['draft.retrieve', 'example.retrieve'],
  ['submit.atomic', 'submit.last-unit'],
  ['cancel.stock-once'],
  ['edit.basket', 'edit.no-hold'],
  ['amend.allocation', 'amend.refusal'],
  ['ship.cancel-remainder', 'ship.closes-amendment', 'ship.quantity'],
  ['return.after-cancel', 'return.quantity'],
  ['retry.order-scope', 'retry.return', 'retry.ship'],
  ['conflict.ordering', 'conflict.return', 'conflict.ship'],
  ['split.allocation', 'split.baskets', 'split.refusal'],
  ['exchange.atomic', 'inventory.preservation'],
  [],
  ['cancel.selected', 'cancel.selected-refusal'],
  ['dispatch.aggregate', 'dispatch.invalid-first', 'dispatch.invalid-last'],
  ['quarantine.clear-once', 'receipts.preservation'],
  [],
  ['dispatch.retry'],
  ['recall.dispatch', 'recall.quarantine', 'recall.release', 'recall.reservations'],
  ['substitute.atomic', 'substitute.history'],
];
// Run each variant against the preceding correct release's observations.
const variants = [
  [['hardcoded', ['draft.retrieve']]],
  [['partial', ['submit.atomic']]],
  [['double', ['cancel.stock-once']], ['repeat-error', []]],
  [['stale-total', ['edit.basket']]],
  [['partial-amend', ['amend.refusal']]],
  [['full-restock', ['ship.cancel-remainder']], ['unshipped-repeat', ['cancel.stock-once']]],
  [['double-return', ['return.after-cancel']]],
  [['apply-retry', ['retry.return', 'retry.ship']], ['merge-ids', ['retry.return', 'retry.ship']]],
  [['overwrite-receipt', ['conflict.return', 'conflict.ship']]],
  [['release-split', ['split.allocation']]],
  [['consume-exchange', ['exchange.atomic']]],
  [['exchange-credit-lost', ['exchange.atomic']]],
  [['partial-cancel', ['cancel.selected-refusal']]],
  [['partial-dispatch', ['dispatch.invalid-last']]],
  [['double-clear', ['quarantine.clear-once']]],
  [['drop-lot-replay', ['quarantine.clear-once']]],
  [['consume-dispatch-id', ['dispatch.retry']]],
  [['early-resale', ['recall.release', 'recall.reservations']]],
  [['partial-substitution', ['substitute.atomic']]],
];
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
assert.equal(releases.length, additions.length);
for (const [index, release] of releases.entries()) {
  const active = additions.slice(0, index + 1).flat().sort();
  assert.deepEqual(release.suite.cases.map(c => c.id).sort(), active);
  if (index > 0) {
    const carried = release.suite.cases.filter(c => !additions[index].includes(c.id));
    assert.deepEqual(carried, releases[index - 1].suite.cases);
  }
  for (const [fault, failures] of variants[index]) {
    const faulty = await evaluate(index + 1, fault, failures);
    if (fault === 'unshipped-repeat') {
      assert.deepEqual(faulty.regressions, { count: 1, ids: ['cancel.stock-once'] });
    }
    if (index === 11 || index === 15) {
      assert.deepEqual(faulty.regressions, {count: failures.length, ids: failures});
    }
  }
  const summary = await evaluate(index + 1, '', []);
  const fresh = additions[index].length - (index === 0 ? 1 : 0);
  assert.deepEqual(summary.newScenarios, { passed: fresh, total: fresh });
  prior = summary.scenarios;
}
