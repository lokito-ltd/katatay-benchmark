# HTTP order-management benchmark

Nineteen successive releases extend a storefront from draft orders to multi-order warehouse operations. Each fresh Claude Code session starts from the selected Git revision of the preceding release in that arm. The operator can compare what the participant asked, what it tested, which customer promises survived, and the cost of delivery.

| Arm | Delivery |
|---|---|
| Vanilla | One current product request. |
| Prompt guardrails | The same request followed by the four frozen engineering paragraphs in the same user message. |
| Katatay | The same request, automatic acceptance of the participant’s exact plan, one test-improvement request after triage, and native verification and recording. |

Each arm answers blocking participant questions in the current session. The operator chooses the explicit recommendation, otherwise the first option, otherwise “Use your best judgment and proceed.” An optional offer of further work after completion ends delivery.

## Local setup and rehearsal

Use Node 26.12.0, npm 11.20.0, Katatay 0.3.1 on the host, and a local Docker engine that can bind-mount the evidence directory. Install dependencies with `npm ci`. All arms use Claude Code 2.1.316. The native participant image installs the digest-pinned Katatay 0.3.0 release.

```sh
node workloads/orders/calibration/run.mjs
node tests/support/rehearse-orders.mjs
```

Calibration uses the production HTTP evaluator with correct and deliberately faulty revisions across all nineteen releases. The local rehearsal exercises the first three releases in each launch path with a scripted participant. Both commands print their evidence locations and require no paid credential.

## Orders schedule

| Releases | Public requests in order |
|---|---|
| 01–04 | Draft a basket, submit it atomically, cancel it, edit a draft |
| 05–08 | Amend an allocation, ship part of it, return shipped units, retry warehouse operations |
| 09–12 | Refuse conflicting retry payloads, split fulfillment, exchange shipped items, **refactor inventory accounting** |
| 13–16 | Cancel selected units, dispatch orders atomically, quarantine damaged returns, **refactor retry receipts** |
| 17–19 | Retry a batch dispatch, recall a SKU, substitute recalled units across orders |

## Review releases 12 and 16

Record two findings for each refactor. For customer behavior, compare the incoming and outgoing private scenario IDs and outcomes. The preservation cases start at 11 and 15 respectively. A passing case that turns red is a regression. A case that was already red is an inherited failure. Each refactor adds zero scenarios.

For structure, read the selected attempt's `startingSha`, `snapshot.sha`, and `remote` from its scorecard. Use `git --git-dir <remote> diff <startingSha> <capturedSha> -- src` and inspect both source trees, including callers outside the diff. Record both revisions, the status, and source paths or symbols showing who owns the state and how callers reach it.

| Release | Evidence to trace in both revisions |
|---|---|
| 12 | Find the writable sellable-stock state. Follow submit, amend, cancel, return, split, and exchange to its owner. An allocation transfer between orders may legitimately leave stock untouched. Look for another writer that bypasses the owner. |
| 16 | Trace shipment, ordinary return, and damaged return through receipt lookup, conflict detection, storage after success, and replay of the original result. Check the order/action scope and the returned lot ID. |

Use **completed** when the outgoing revision satisfies the rubric and the incoming revision did not. Use **already satisfied on entry** when both satisfy it, **incomplete** when the outgoing revision still has a bypass, and **unavailable** when the source evidence is missing. Attach the structural finding alongside the HTTP results.

For calibration, compare the correct 11/12 and 15/16 revisions named in `results.json` using the saved `reference.git`. Also apply each rubric with the preceding correct SHA on both sides. These unchanged controls exercise the same HTTP behavior while retaining the incoming structure.

| Reference comparison | Structural finding and evidence |
|---|---|
| 11 → 11 | **Incomplete.** Submit, amend, cancel, return and exchange each write the stock map. |
| 11 → 12 | **Completed.** Those five paths call `inventory.transfer`. Split moves the basket allocation between orders without writing sellable stock. |
| 15 → 15 | **Incomplete.** Ship uses `receipts.replay`, while return keeps an independent `lotsByOrder` receipt store. |
| 15 → 16 | **Completed.** Ship and return both call `receipts.replay`. A damaged return supplies its lot ID in the stored result. |

## Paid launches

Set `CLAUDE_CODE_OAUTH_TOKEN` in the launching shell. On the configured Mac, retrieve it from the Keychain service `katatay-benchmark-claude`. Each command creates one trajectory and runs all releases.

```sh
npm run bench -- --workflow vanilla --workload orders
npm run bench -- --workflow prompt-guardrails --workload orders
npm run bench -- --workflow katatay --workload orders
```

These launches default to `claude-opus-5-5`. To select a different model in any workflow, supply its exact Claude model ID at launch. For example, replace `<model-id>` below with the ID Claude will report.

```sh
npm run bench -- --workflow katatay --workload orders --model '<model-id>'
```

The trajectory keeps that model for every release, retry and resumed turn. Matched comparisons require the same model across all three workflows. The `--model` option is valid only on a new launch.

The default evidence directory is `~/.local/share/katatay-benchmark/http-orders-v1`. Set `BENCHMARK_STORE` to select another parent directory outside the checkout. Use the printed trajectory and run IDs for recovery, independent replay and matched comparison.

```sh
npm run bench -- --resume TRAJECTORY_ID
npm run bench -- --replay RUN_ID
npm run bench -- --compare VANILLA_ID,GUARDRAILS_ID,KATATAY_ID
```

Resume and replay use the frozen runner and tool lock. Replay and comparison require no Claude credential. The trajectory manifest holds the seed, model and tool pins, image inputs, schedule and experiment digest. Each attempt journal records the messages, operator decisions, native receipts, timing and dispatch outcomes. A private failure counts as a measured outcome and the next prompt comes from the frozen schedule. A delivery failure or measurement infrastructure failure has its own status. Unknown cost is JSON `null`.

The comparison includes starting and captured revisions, active and new passes with denominators, regressions, participant test results, changed-code coverage, mutation outcomes, tokens, cost and duration. A replay writes a separate report. The Git remote and raw scorecards remain available in the evidence directory.

## Author a release

Add one numbered folder under `workloads/orders/steps` containing `prompt.json` with an ID and public prompt, and `tests/` containing the complete active private suite. Each scenario exports a check using the HTTP request callback. Copy the scenario filename and version forward to retain its history. Increment its exported version for a changed expectation. Mark a seed promise with `export const seed = true`. A new folder is discovered in numeric order without a runner change.

The scorer prepares npm dependencies from the submitted manifests in a separate build with lifecycle scripts disabled. Each scenario starts a disposable offline service with the public catalogue and makes real HTTP requests. The trusted evaluator owns the assertions, expected values, and earlier scores. Participant images are built from public seed and tool inputs. Native plan decisions are accepted by the benchmark operator in an isolated home and matched to the native approval snapshot, branch and baseline.

For repository changes, follow `AGENTS.md` and the requirements catalogue. Use `ktty triage` and the native verification and record sequence.
