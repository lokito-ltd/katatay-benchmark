---
status: active
---

Every participant turn uses the Claude model selected at trajectory launch, which defaults to claude-opus-5-5.

## Scenarios

- [AC0013.1] A trajectory launched without a model selection requests claude-opus-5-5 on every participant turn.
- [AC0013.2] A participant turn reporting a different model cannot complete successfully.
- [AC0013.3] A trajectory launched with an explicit model requests that model on every participant turn across releases.
- [AC0013.4] Resuming a trajectory requests its saved model for outstanding participant turns.
- [AC0013.5] A replacement attempt requests the model selected at trajectory launch.

## Why

Changing the default model must preserve the identity of earlier experiments.
