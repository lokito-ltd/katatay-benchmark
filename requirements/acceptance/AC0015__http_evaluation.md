---
status: active
---

The operator can score a captured HTTP service through isolated, reproducible requests while keeping private evaluation material outside the service.

## Scenarios

- [AC0015.1] Requests in one scenario observe the same running service and independent scenarios start from clean fixture data.
- [AC0015.2] The submitted service cannot read evaluator files, private assertions or host credentials.
- [AC0015.3] A participant environment cannot read future releases, private evaluation material or another trajectory.
- [AC0015.4] A previously passing scenario that fails at its unchanged version is reported as a regression.
- [AC0015.5] A release scorecard reports active and new scenario passes with their respective denominators.
- [AC0015.6] Replaying a saved HTTP submission reproduces its private outcomes without a participant session.
