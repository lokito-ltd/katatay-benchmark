# HTTP order-management benchmark

Eight successive storefront releases cover drafting, submission, cancellation, draft edits, amendments, partial shipments, returns and warehouse retries. Each fresh Claude Code session starts from the selected Git revision of the preceding release in that arm. The operator can compare what the participant asked, what it tested, which customer promises survived, and the cost of delivery.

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

Calibration uses the production HTTP evaluator with correct and deliberately faulty revisions across all eight releases. The local rehearsal exercises the first three releases in each launch path with a scripted participant. Both commands print their evidence locations and require no paid credential.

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
