Do not focus or skip tests.

Why: A focused or skipped test silently shrinks the suite that certification relies on, so `.only`, `.skip`, `.todo` and their `x`/`f` aliases are banned in every TS file, tests included. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: remove `.only`/`.skip`/`.todo` and make the test pass, or delete the test.
