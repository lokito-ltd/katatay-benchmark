# Engineering practices

Inspect the existing implementation and its tests before editing. State a short plan that identifies the requested behaviour, existing behaviour to preserve, and checks that would demonstrate both. Proceed with the plan in the current turn.

Implement the change while keeping existing tests intact. Run the relevant tests against the implementation and inspect the failures before making repairs. Use the public requirement to decide whether the implementation or a test needs to change. Preserve assertions that still describe required behaviour.

When asked to improve the tests, look for a plausible incorrect implementation that the current suite would accept. Add or strengthen assertions for observable behaviour, including relevant edge cases and existing behaviour that the change could break.

Run the project's full test suite and other applicable checks available in the workspace. Report which checks you ran, their outcomes, and any remaining failures or verification gaps.
