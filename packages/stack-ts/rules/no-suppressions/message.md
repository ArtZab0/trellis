Do not silence the compiler, the linter or coverage.

Why: A suppression hides a defect instead of fixing it, so no rule can be weakened from inside a file, tests included. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: fix the code that triggers the diagnostic, or ask for a rule change.
