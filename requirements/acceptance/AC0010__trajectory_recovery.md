---
status: active
---

The operator can recover a two-step trajectory after interruption while preserving attempt identity, delivery cost evidence and published results.

## Scenarios

- [AC0010.1] Recovery after publication scores the already published revision without starting another development session for that step.
- [AC0010.2] Repeated or concurrent recovery preserves completed results and sends at most one improvement request per attempt.
- [AC0010.3] A confirmed development infrastructure failure before publication permits one automatic replacement from the same starting revision.
- [AC0010.4] An exhausted infrastructure retry retains both attempt identities, termination reasons and available delivery costs.
- [AC0010.5] A participant failure or native gate refusal retains its outcome without triggering an infrastructure retry.
- [AC0010.6] A publication that does not match the saved trajectory and attempt is refused during recovery.

## Why

An interrupted experiment must retain the evidence needed to identify, cost and score each attempt.
