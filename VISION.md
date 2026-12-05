# Katatay Incremental Software Development Benchmark

**Status:** Draft vision for discussion and refinement  
**Project:** Katatay Harness — https://katatay.com  
**Audience:** Engineers and agents designing and implementing the benchmark  
**Date:** 5 December 2026

## 1. Vision

Run the same pinned Claude Opus model through **15 ordered changes to one project** under three workflows: vanilla Claude Code, prompt guardrails and Katatay Harness. After each change, independently measure which behaviours work, which previously working behaviours regressed, the state of the project’s own tests, and the tokens and time spent delivering the change.

The benchmark should model continuous software development, rather than treating every coding task as an independent problem. Agents must build on their previous work, preserve existing behaviour, accommodate changes to business rules and manage the consequences of earlier implementation decisions.

Katatay's proposition is that deterministic engineering checks can guide non-deterministic coding agents. We want to establish whether those checks provide measurable value beyond conventional prompting, even when the human operator contributes no substantive engineering judgement.

The benchmark must be designed to reveal disadvantages as well as benefits. Results must not assume that Katatay wins.

## 2. Research questions and hypotheses

**Primary question:** Can an AI coding agent using Katatay sustain better behavioural correctness across successive software changes than the same agent operating without Katatay?

Secondary hypotheses to test:

- Katatay reduces unintended regressions and the accumulation of unresolved behavioural defects.
- Katatay produces more effective tests, not merely more tests or higher coverage.
- The additional cost of planning, verification and test improvement is justified by the improvement in successful delivery and reduction in rework.
- Deterministic enforcement adds value beyond equivalent natural-language engineering instructions.

These are hypotheses, not existing experimental findings.

## 3. Experimental configurations

The first automated experiment will use **Claude Opus through Claude Code** as the reference agent. Pin the exact model identifier, agent version and relevant runtime settings before the experiment begins. Do not silently substitute a different model.

| Group | Configuration | Engineering controls | Operator |
|---|---|---|---|
| A — Vanilla | Claude Code | Default agent workflow; no Katatay-specific instructions or checks | Deterministic, no substantive judgement |
| B — Prompt guardrails | Claude Code | Engineering instructions equivalent to Katatay's practices, expressed in `CLAUDE.md` or equivalent project instructions | Deterministic, no substantive judgement |
| C — Katatay | Claude Code + Katatay Harness | Katatay's actual planning, verification, test-quality and recording mechanisms | Unsupervised automatic approvals |

The main comparison is the complete Katatay workflow against vanilla and prompt-based alternatives. Group B is especially important: it tests whether deterministic enforcement adds value beyond instructions alone.

Keep the starting product code, model, requirement sequence, environment and available engineering tools comparable. Every group receives the same fixed request to improve tests once after implementation, within the current change’s session. The pilot measures token usage and elapsed time without imposing experimental token or time caps.

Do not give one group additional human guidance, defect reports or corrective hints. Additional Katatay-generated feedback, verification and retries are part of its treatment and must be measured, not artificially suppressed.

## 4. Incremental development benchmark

### 4.1 Workload

Each independent development trajectory begins from the same seed project and receives the same ordered sequence of business requirements. The codebase evolves independently in each trajectory; it is never replaced with a reference implementation after a failed requirement.

The workload should contain interacting changes, including:

- New features and acceptance scenarios.
- Modifications to existing business rules, including intentional retirement or replacement of previous behaviour.
- Cross-cutting changes affecting multiple features.
- Edge cases and error handling.
- Bug fixes, refactoring and behavioural preservation.
- Potentially concurrency, idempotency and other interacting correctness constraints where appropriate.

A TypeScript order management system is a candidate domain, not yet a final decision. For example: creation and validation, inventory reservation, payment, cancellation, refunds, discounts, concurrent processing and idempotency. The benchmark must be challenging enough to expose differences without being so complex that most trajectories fail immediately.

Prefer a stable, externally testable API contract so participants can choose their own implementation, internal architecture and tests. Requirements should describe what the software must do, not prescribe the solution. Release only the current and earlier requirements to the agent; future requirements remain hidden.

### 4.2 Execution protocol

For each configuration and repetition, initialise one local bare Git remote outside the benchmark repository from the pinned product seed. That remote holds the trajectory’s code, documentation, tests and relevant harness state across changes. Add the engineering instructions or hooks appropriate to its assigned group.

For each change:

1. The orchestrator clones the latest trajectory revision into a new directory. It starts a writable development container with a fresh Claude home and agent session. The participant sees its workspace and the released requirements. Future changes, the benchmark checkout and other trajectories stay private.
2. Release the current requirement. Let the participant implement it and run its own tests. Send the common test-improvement request once in the same session and apply the group’s completion protocol.
3. End the session. The orchestrator owns commit and push, preserves the exact resulting revision, and records the completion status. Preserve partial work from incomplete attempts as diagnostic revisions. Only Katatay’s native record process can establish that a Katatay change was recorded.
4. Evaluate that revision in a clean environment after **every** change. Score all currently applicable private scenarios and run the participant’s own suite separately.
5. Save a machine-readable result outside the trajectory keyed by trajectory, step and commit SHA. Release the next predetermined requirement from the actual latest revision regardless of the private score.

Private results must never trigger a corrective prompt, reset, rollback or extra attempt visible to the participant. Record participant build/start failures and infrastructure failures separately. Define recovery rules before the scored experiment and apply them consistently across groups.

## 5. Unsupervised automated Katatay operator

For the first experiment, the Katatay operator does not review plans for correctness or make substantive engineering decisions. It follows a deterministic policy:

```text
Receive requirement
    -> Agent produces plan
    -> Automatically approve plan / amendments
    -> Agent implements change and runs Katatay checks
    -> Operator requests test improvements
    -> Agent improves tests and runs Katatay checks
    -> Record change through Katatay's normal workflow
    -> Operator commits and pushes the completed change
    -> Independent evaluator scores the resulting snapshot
    -> Release next requirement
```

Automatic approval means approving decisions normally reserved for the operator, **not bypassing Katatay's deterministic verification gates**. Preserve its normal verification, mutation/coverage policies where configured, feedback loops, test protection and record conditions. Failed checks may cause rework. The delivery measurements include these retries. If a gate cannot be satisfied, report the failure; do not override it or falsely record completion.

Operator commands should execute outside the participant's control. Commit and push are performed by the operator, using scoped credentials unavailable to the coding agent. For groups A and B, use equivalent external commit/push and test-improvement policies, without adding verification gates that are unique to Katatay.

Commit/push completed changes to isolated run branches. Capture failed or incomplete attempts as independent snapshots or explicitly marked diagnostic revisions, without representing them as successful Katatay records. All attempts must be available for evaluation.

The preferred implementation is an external adapter using existing Katatay operator interfaces. Inspect the actual Katatay version and its supported Claude Code integration before choosing CLI commands, hooks or APIs. If automation requires changes to Katatay, document and version those changes; do not silently change the product's checks to make the benchmark work.

## 6. Independent secret evaluator

The evaluator is the benchmark's source of truth about externally observable behaviour. It is independent of the agents' own tests and of Katatay's verification results.

- Write independently authored acceptance scenarios in TypeScript using Vitest. Keep them in the trusted benchmark repository with the orchestrator so one revision pins both. The participant container has no access to that checkout.
- Use black-box tests through the agreed public interface wherever practical. Avoid requiring a particular internal implementation.
- At step N, evaluate every currently applicable scenario from steps 1 through N, not scenarios from future steps.
- Assign stable scenario IDs, a requirement mapping and a version/lifecycle to each scenario. Explicitly mark superseded scenarios and distinguish intentional changes in behaviour from regressions.
- Evaluate a snapshot in a clean environment; do not copy secret tests, evaluator logs, credentials or results into the participant workspace.
- Run the submitted product inside a clean evaluation container. For farewell, a small Node caller invokes the exported function inside the container and returns its value. Trusted Vitest tests assert the expected result outside the container. Hidden test source, expected answers and orchestration credentials stay on the trusted side.
- Restrict network access, cross-run access and future requirement access. Participants must not be able to inspect other runs, CI logs containing secrets or private evaluator files.
- Validate the evaluator against known-correct and deliberately faulty implementations before scoring participants. Test stability and expected scenario outcomes must be established independently.

The requirements, scenarios and scoring policy should be frozen for a scored experiment. Any subsequent corrections require a documented benchmark revision and comparable reruns.

## 7. Per-step scorecard

Measure each submitted revision, including incomplete attempts. Keep scenario IDs, versions and results so that a later comparison can distinguish a regression from an intentional rule change.

| Measure | What the result records |
|---|---|
| New or revised behaviour | Passing / total active scenarios introduced or revised at this step. |
| Cumulative behavioural correctness | Passing / total active acceptance scenarios across all requirements released so far. |
| Regressions | Count and IDs of previously passing, still-applicable, unchanged scenario versions that now fail. Exclude retired or replaced versions. |
| Participant test results | Passed, **failed** and skipped counts, with the names of failing tests. Record zero tests collected and suite startup failure as distinct outcomes. |
| Changed-code coverage | Lines covered / changed executable lines and branches covered / eligible branches on the change, measured by V8 with participant tests. |
| Mutation results | Surviving, killed and total mutants on changed code using Stryker with participant tests. Identify other mutant outcomes and record the reason for unavailable measurements. Use common tool versions, operators and exclusions across workflows. |
| Delivery cost | Input, output and cache token counts as reported by Claude. Measure wall-clock delivery time across implementation, test improvement, verification and retries through snapshot capture. Record independent evaluation time separately. |

Correctness and test-suite health have separate fields. A revision can pass 12/12 private scenarios and still have two named failing participant tests. Only participant tests contribute to coverage and mutation measurements. If a red suite prevents mutation testing, record mutation as unmeasured with that reason. A completed run with zero surviving mutants records zero and the measured total.

Keep the denominator with each measurement, including a zero denominator when there are no applicable scenarios or changed branches. Preserve execution errors so readers can distinguish a missing observation from a measured failure. Different implementations can produce different mutant populations. Katatay’s blast-radius predictions remain internal to its workflow and carry no benchmark score.

## 8. Reporting and experimental integrity

Plot each workflow’s cumulative correctness across the 15 changes. Show new or revised scenario outcomes and regressions beside participant test health, coverage, mutation results, tokens and elapsed time. Retain observations from unsuccessful attempts.

Report per-trajectory results, distributions across repetitions, differences in percentage points and relative changes where appropriate, and uncertainty intervals when justified by the sample size. Treat the independent trajectory, not each correlated scenario or step, as the principal replication unit. Steps in one trajectory share a codebase and are correlated.

Publish successes and failures, protocol deviations, timeouts, costs, harness/model versions and configurations. Keep raw machine-readable observations and enough execution evidence to reproduce and audit results. Freeze experiment settings before the scored run; do not tune the workload selectively after seeing the outcome.

The benchmark should ultimately be independently reproducible and suitable for external comparisons. Publish the methodology, public requirements, seed project, orchestration and aggregate results once validated. Decide how to release audit evidence and hidden tests without contaminating subsequent evaluations (for example, a retired test set or a fresh held-out set). Public benchmarks such as SWE-bench may complement this experiment, but do not replace the longitudinal workload.

## 9. Proposed implementation architecture

The benchmark itself will be developed using **Codex + Katatay**, with the human project owner approving development plans initially. Claude Opus is the participant in the experiment, not the agent responsible for developing the benchmark.

The trusted orchestrator runs on Node.js and is written in TypeScript. It drives headless Claude Code, Git and the containers, then stores JSON or JSONL results outside participant workspaces. A single benchmark repository holds the seed, runner configurations, requirement schedule, private Vitest evaluator and reporting code.

| Location | Responsibility and lifetime |
|---|---|
| Trusted host | Controls the schedule, deterministic operator, trajectory remotes, commit/push, private evaluator and results. Pins the benchmark revision and product seed. |
| Local bare remote per trajectory | Keeps the project revision across changes. Remotes live outside the benchmark checkout. |
| Development container | One writable clone, fresh home and fresh Opus session per change. Only the Katatay group receives harness enforcement. |
| Evaluation container | Runs the exact submitted revision without Claude credentials. Participant tests and private behavioural evaluation use separate runs from that revision. |

Pin model and agent versions, dependencies, harness release, image, operator policy and requirement/scenario manifests. Record the observed model and runtime versions with each run.

## 10. Delivery milestones

The **farewell pilot is outside the scored 15 changes**. All three workflows receive the same public contract. Add `farewell(name, phrase?)` to the greeting project. A named visitor receives `Goodbye, Ada!`, an empty name receives `Goodbye, world!`, and `farewell('Ada', 'See you')` returns `See you, Ada!`. Existing greeting behaviour must continue to pass.

1. **Vanilla farewell end to end.** From the greeting seed, run one vanilla session through implementation and the test-improvement request. Capture the revision, evaluate it and produce one complete scorecard, including any failures.
2. **Prompt guardrails.** Repeat farewell from the same product seed with the engineering instructions enabled. Use the same operator request and evaluator.
3. **Katatay.** Run farewell from the seed through planning, unsupervised approval, implementation, test improvement, verification, record, commit and push. Score the resulting revision through the same evaluator.
4. **Consecutive changes.** Run at least two successive changes per trajectory. Demonstrate that a fresh session inherits the prior revision and that private scores never affect the next requirement.
5. **Scored experiment.** Freeze the project contract, 15 ordered changes, active scenario versions and scoring policy. Run all three workflows through the sequence and publish the per-step comparison. Decide the number of independent repetitions before scoring.

## 11. Open decisions

- Finalise the scored project’s public API, the 15 requirements and the private scenarios that establish their outcomes. TypeScript order management is the candidate domain.
- Define comparable failure and infrastructure-retry policies, including how to score a product that cannot start.
- Choose the repetition count and the release policy for audit evidence and private scenarios.
- Validate evaluation isolation and the full unattended Katatay record and push sequence in the pilots.

## 12. Current status

The live approval experiment used headless Claude Code 2.1.316, Claude Opus `claude-opus-4-6` and Katatay 0.2.0. Opus presented a farewell plan. The deterministic operator approved it and Katatay recorded the exact 2,198 bytes. The run ended at the transition to implementation.

The farewell function remains to be implemented. The next milestone is the independently evaluated **vanilla** farewell run. The approval experiment supplies evidence for one step of the later Katatay pilot.
