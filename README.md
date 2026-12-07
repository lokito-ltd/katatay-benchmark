# Katatay benchmark

This project will measure how deterministic engineering checks affect cumulative behavioural correctness and the cost of delivering successive changes. The comparison has three arms. Vanilla uses Claude Code defaults. The prompt arm gives Claude Code equivalent engineering instructions. The Katatay arm adds the harness and an unsupervised Katatay operator. All three use the same pinned Claude Opus model.

Each arm starts at the same seed revision and receives the same sequence of requirements, budgets and operator instructions, allowing only the workflow differences under study. Each requirement opens a fresh agent session. Code, documentation, tests and relevant harness state carry forward within each arm. The independent evaluator runs after each pushed change against a separate, private acceptance repository. Its results go only to the evaluator's store. Later requirements are fixed in advance.

## First milestone

Run one small change through plan approval, implementation, test improvement, verification, record, commit and push. Drive the existing Katatay operator interfaces with deterministic code. Preserve refusals, holds, rework and amended-plan approvals. Capture the pushed revision so an independent evaluator can consume it. The comparison arms and metric aggregation follow this milestone.

A run needs an isolated participant workspace, a separately controlled destination for pushes and an operator outside the participant's write boundary. Keep the model identifier, agent and harness versions, dependency lock, seed revision, budgets and requirements with machine-readable run evidence. Capture correctness after each change, implementation success, regressions, defect lifetime and recovery, false completion, predicted and observed blast radius, coverage, mutation score, tokens, cost, duration, cost per correct change, verification failures and rework.

## Developing the benchmark

Use Node 26.12.0, npm 11.20.0 and the external Katatay 0.3.1 distribution (schema 1) on the host PATH. Install project dependencies with `npm ci`. Run `npm run typecheck` and `npm test`. The baseline greeting exercises the setup checks. Katatay governs changes to this repository. Present each requirement and its public acceptance scenarios in a plan before changing the implementation.

Keep strict TypeScript in `src/`, Vitest tests in `tests/`, public requirement evidence in `tests/acceptance/` and slow tests in `tests/slow/`. The V8 coverage floors for `src/` are 90% lines and 85% branches. Stryker mutates changed lines with a 300-second budget. The project uses the reporters shipped with its pinned external harness. Keep secret suites, their credentials and their results outside participant environments.

## Vanilla farewell pilot

Run `npm run bench -- --workflow vanilla --workload farewell` with Colima or another local Docker engine running. Supply the subscription token to the launching process through `CLAUDE_CODE_OAUTH_TOKEN`. The runner builds the pinned Claude Code image, sends the two versioned prompts in one session, captures the product revision, and prints the path to its JSON report. Each invocation starts a new trajectory.

On macOS, the benchmark subscription token is stored in Keychain Access as a generic password with service name `katatay-benchmark-claude`. Run this from the checkout to supply the token to one pilot process. Choose `vanilla`, `prompt-guardrails`, or `katatay` for the workflow.

```sh
(
  CLAUDE_CODE_OAUTH_TOKEN="$(security find-generic-password -s katatay-benchmark-claude -w)" || exit 1
  export CLAUDE_CODE_OAUTH_TOKEN
  npm run bench -- --workflow katatay --workload farewell
)
```

The default private store is `~/.local/share/katatay-benchmark`. To choose another location, set `FAREWELL_STORE` to a directory outside the checkout that the Docker engine can bind-mount. The report identifies the bare remote and both product revisions. A product scenario failure is a measured outcome. Session and infrastructure failures have their own statuses.

Run `npm run bench -- --replay <run-id>` against the same store to score the submitted revision again without a Claude credential. Each replay writes its own file beside the original report. The scorecard includes the two seed greetings, three farewell scenarios, participant test counts and failing names, changed-line and branch-arm coverage, and mutation outcomes. Raw participant reports sit in the adjacent `.json.evidence` directory. Both evaluations use the captured SHA. Changed-code measurements compare it with the run's starting SHA.

Vitest and Stryker run offline in separate disposable containers with the locked measurement tools. A red participant suite retains its results and records why mutation was unavailable. The command exits unsuccessfully for incomplete delivery or evaluation infrastructure failures. The JSON preserves completed observations in either case.

## Prompt-guardrails farewell pilot

Run `npm run bench -- --workflow prompt-guardrails --workload farewell` with the same engine and credential as the vanilla pilot. Both arms start from the pinned greeting seed and receive the same two operator messages. On each turn the guardrails workflow appends the versioned engineering instructions to Claude's system prompt. The host captures the submission and scores it through the same evaluator.

In `result.json`, inspect `workflow`, `startingSha`, `session.turns` and `pins` to compare runs. For guardrails, `engineeringInstructions` contains the source path, SHA-256 digest and full text. Vanilla manifests store `null` in this field. Use the same `--replay <run-id>` command for either workflow.

## Katatay farewell pilot

Run `npm run bench -- --workflow katatay --workload farewell` with the same Docker engine and credential. The participant image adds the digest-pinned Katatay 0.3.0 distribution and its project hooks. The unsupervised Katatay operator approves the exact plan presented, matches it to the native approval, and sends the common improvement request once after triage. The host publishes a completed revision only after Katatay records the improved tree.

The `katatay` section of the result identifies the governed baseline, branch, approvals and recording evidence. The published run ref or diagnostic ref identifies the submitted SHA. Use the same replay command to independently score either outcome.

## Authoring a farewell step

Copy a numbered folder under `workloads/farewell/steps/` to the next number. Give the new release a unique ID in `prompt.json` and write the exact public prompt for its fresh session. Its `tests/` folder is the complete private suite for that release. Each TypeScript file defines one scored behaviour. Keep its filename stable across steps.

For example, `farewell.empty.test.ts` in step two revises the empty-name rule:

```ts
import { check, expect } from '#benchmark';

export const version = 2;

export default check(async call => {
  expect(await call('farewell', '')).toBe('Goodbye, friend!');
});
```

A new file defaults to version 1. Bump the version when its expectation changes. Copy a test with its current version to carry it forward. Remove its file from the new step to retire it. Use `export const seed = true` on behaviours already present in the seed. Optional shared TypeScript helpers live in `workloads/farewell/helpers/` and can be imported as `#helpers/name`. Keep product assertions in the step tests. The host freezes the selected prompts, test sources and evaluator helpers before development. The private files stay with the host.

Run `npm run bench -- --workflow vanilla --workload farewell --steps 2` to run the first two numbered releases. After adding a third folder, use `--steps 3`. Each scorecard lists the added, revised and retired test IDs, plus source edits at the same version. A previously passing test of the same identity and version can count as a regression.

## Two consecutive farewell changes

Run `npm run bench -- --workflow vanilla --workload farewell --steps 2` with the usual Docker engine and credential. Substitute `prompt-guardrails` or `katatay` for the other workflows. The command prints the trajectory ID, manifest path and per-attempt scorecard paths. The one-step invocation still runs the original pilot.

The manifest freezes both releases before development. The first adds farewell. The second changes its empty-name fallback to `friend`, including for a custom phrase. Each release gets a fresh session and checkout. Step two starts at the selected step-one submission, including a diagnostic submission. Katatay keeps the first change’s history and opens a new branch with that revision as its target. Each step records the active scenario versions, new or revised cases, regressions, participant measurements and delivery costs. Private scores stay on the host.

Run `npm run bench -- --resume <trajectory-id>` in the same store after an interruption. Resume checks the saved attempt against its Git ref. Once published, a revision can finish scoring without a Claude credential. Supply the credential when unpublished files need scanning or a later development session still needs to start. Only one process can advance a trajectory at a time. Use `--replay <run-id>` for a separate evaluation of one submission.

Each attempt retains its own run ID, prompt dispatches, reported token usage, cost, time and termination reason. A dispatch with a null result has unknown usage. An interrupted development session is closed. A confirmed pre-publication infrastructure failure gets one fresh attempt from the same starting revision. A participant failure or native refusal is captured for scoring and progression. If the replacement also fails, its safely captured revision is the selected output. A step without a safe submission blocks the trajectory. Product startup failures are measured outcomes. Evaluator infrastructure errors can be rescored from the saved revision. Earlier evaluation evidence remains beside the latest scorecard.

## Scored orders experiment

Use the same checkout and Docker engine for all three trajectories. New farewell and orders sessions request `claude-opus-5-5`. Existing farewell trajectories resume on their original pin. The first comparison uses one independent trajectory per workflow, with 15 releases per trajectory. The farewell pilot is separate.

Validate the scoring workload locally with `node workloads/orders/calibration/run.mjs`. It creates disposable reference revisions under the Docker-mounted evidence store, evaluates each release, then checks six deliberately faulty products. Calibration requires Docker and uses no Claude credential.

Run the three paid trajectories from the checkout:

```sh
(
  CLAUDE_CODE_OAUTH_TOKEN="$(security find-generic-password -s katatay-benchmark-claude -w)" || exit 1
  export CLAUDE_CODE_OAUTH_TOKEN
  npm run bench -- --workflow vanilla          --workload orders --steps 15
  npm run bench -- --workflow prompt-guardrails --workload orders --steps 15
  npm run bench -- --workflow katatay          --workload orders --steps 15
)
```

Keep the three trajectory IDs printed at launch. Use `npm run bench -- --resume TRAJECTORY_ID` after interruption. The host publishes each changed product to the arm’s local bare Git remote and uses the selected submission as the next baseline. Each fresh Claude session sees the current public contract. Private scenarios run offline against the public order interface.

Generate the local comparison with `npm run --silent bench -- --compare VANILLA_ID,GUARDRAILS_ID,KATATAY_ID`. The JSON includes each attempt, its measurements and its reported cost. A null cost means the full amount was unavailable. Missing submissions remain visible. The comparison accepts one of each workflow with matching frozen inputs and needs no subscription credential.

For a refactor, open the source diff identified by the comparison and inspect the named call sites on both revisions. Record the review at the printed `reviewFile` path as JSON with the submitted `sha` and an `outcome` of `fulfilled`, `unfulfilled` or `pending`. Run the comparison again to include the review. A review can recognise that the preceding revision already consolidated the relevant logic.

### Authoring order releases

Each folder under `workloads/orders/steps` contains the cumulative public prompt and the complete private suite. In its prompt JSON, `provider` names the public adapter in the workload’s providers directory. The optional `review` field describes source changes for a reviewer. A behaviour-preserving refactor copies the preceding private suite and versions. Domain rules, thresholds and historical dates belong here. The catalogue describes the runner.

The seed exports `execute(store, command, context)` and includes a JSON command driver. For example, use `node runtime/driver.mjs "$PWD" /tmp/my-order-store '{"type":"health"}'` in a seed checkout. The private evaluator supplies inputs and reads replies across isolated product processes. For historical scenarios it opens a store written by the preceding Git revision. A failed setup is recorded as `predecessor_failed`. Provider receipts, concurrency barriers and acknowledged capture interruptions let the evaluator observe outcomes across process boundaries.
