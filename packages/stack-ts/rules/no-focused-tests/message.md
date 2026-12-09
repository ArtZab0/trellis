Do not focus, skip or conditionally skip tests.

Why: A focused or skipped test silently shrinks the suite that certification relies on, so `.only`, `.skip`, `.todo`, `.skipIf`, `.runIf` and `.fixme` on `describe`/`it`/`test`/`suite`/`bench`, and the `xit`/`xdescribe`/`xtest`/`fit`/`fdescribe` helpers, are banned in every TS file, tests included. Destructuring aliases such as `const { only } = it` are a known gap. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: remove the modifier and make the test pass, or delete the test.
