Do not use ambient I/O outside `src/live/`: `fetch`, `Date.now()`, `new Date()` with no arguments, `Math.random()` and `process.env`.

Why: Effects go through services so the same code runs in production, tests and deterministic simulation. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: depend on the `Clock`, `Random`, `Http` or `Process` service (for example `Clock.currentTimeMillis`, `Random.next`), or move the call into `src/live/`. `new Date(x)` with an argument is fine.
