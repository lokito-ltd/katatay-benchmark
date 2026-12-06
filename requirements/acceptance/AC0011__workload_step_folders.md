---
status: active
---

A workload author can add a release by adding one numbered step folder containing its public prompt and complete private test suite.

## Scenarios

- [AC0011.1] Adding a fourth step folder makes its prompt and suite runnable in numeric release order without a runner edit.
- [AC0011.2] Each submitted revision is scored against exactly the private tests present in its step folder.
- [AC0011.3] A copied test retains its regression history across a formatting edit at the same declared version.
- [AC0011.4] A test with a revised declared version counts as a revised expectation at that step.
- [AC0011.5] Removing a test from a later step retires it from that step’s score and preserves its earlier results.
- [AC0011.6] Editing the workload after launch leaves the frozen prompt and suite used by resume and replay intact.
- [AC0011.7] The participant receives its released public prompt while the private step suites stay on the trusted host.

## Why

The author can inspect and extend one release by reading its own prompt and tests.
