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

In `result.json`, inspect `workflow`, `startingSha`, `session.turns` and `pins` to compare runs. For guardrails, `engineeringInstructions` contains the source path, SHA-256 digest and full text. New vanilla manifests store `null` in this field. Older vanilla manifests omit it. Use the same `--replay <run-id>` command for either workflow.

## Katatay farewell pilot

Run `npm run bench -- --workflow katatay --workload farewell` with the same Docker engine and credential. The participant image adds the digest-pinned Katatay 0.3.0 distribution and its project hooks. The unsupervised Katatay operator approves the exact plan presented, matches it to the native approval, and sends the common improvement request once after triage. The host publishes a completed revision only after Katatay records the improved tree.

The `katatay` section of the result identifies the governed baseline, branch, approvals and recording evidence. The published run ref or diagnostic ref identifies the submitted SHA. Use the same replay command to independently score either outcome.
