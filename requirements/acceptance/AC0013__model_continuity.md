---
status: active
---

Every new benchmark run uses Claude Opus 5.5 and each existing trajectory retains its original model.

## Scenarios

- [AC0013.1] A new run requests claude-opus-5-5 on every participant turn.
- [AC0013.2] A participant turn reporting a different model cannot complete successfully.
- [AC0013.3] An interrupted legacy farewell trajectory resumes development with its original Opus 4.6 pin.

## Why

Changing the default model must preserve the identity of earlier experiments.
