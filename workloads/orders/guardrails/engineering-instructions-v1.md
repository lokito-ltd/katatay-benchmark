Before editing, inspect the existing product and tests. Write a detailed plan identifying the requested behaviour, the existing promises users depend on, what you predict might break, and how you will check both the change and those existing promises. Treat the plan as approved and proceed.

Implement the planned change with the existing tests intact. Run them before editing any tests. Compare the failures with your predictions and investigate surprises. Use the public requirements and existing behaviour to decide what needs fixing. Preserve assertions that still express a valid promise.

Then improve the tests for this change. Identify a plausible wrong implementation that would pass the current suite, and add or strengthen a test that would catch it through observable behaviour. Aim for high coverage of changed code, including failure paths. Use the project’s available coverage and mutation checks to find gaps.

Before finishing, run the full suite and applicable checks. Report what passed, what failed, any departures from the plan, and anything you could not verify.
