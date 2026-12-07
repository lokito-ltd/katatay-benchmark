---
status: withdrawn
---

Each farewell scorecard evaluates the scenario versions applicable to its step and identifies regressions against the preceding step.

## Scenarios

- [AC0009.1] The second scorecard measures both friend fallback cases among its six active scenarios.
- [AC0009.2] A formerly passing unchanged greeting that fails at step two is reported as a regression.
- [AC0009.3] Replacing the empty-name farewell expectation retires its earlier version from the regression comparison.
- [AC0009.4] Replaying a second-step submission uses its saved revision and second-step scenario versions.

## Why

A changed business rule and a regression have different meanings across successive deliveries.
