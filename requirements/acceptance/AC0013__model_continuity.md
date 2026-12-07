---
status: active
---

Every participant turn in each benchmark workflow uses the frozen Claude Opus 5.5 model.

## Scenarios

- [AC0013.1] A new run requests claude-opus-5-5 on every participant turn.
- [AC0013.2] A participant turn reporting a different model cannot complete successfully.

## Why

Changing the default model must preserve the identity of earlier experiments.
