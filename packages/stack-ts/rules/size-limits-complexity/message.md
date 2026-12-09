Functions are limited to a cyclomatic complexity of 10.

Why: Every branch is another path to test and to misread. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: split the function by branch, or replace the branching with a lookup table or a `Match` expression.
