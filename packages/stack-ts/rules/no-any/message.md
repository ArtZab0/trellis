Do not use `any`.

Why: The certified stack bans explicit `any`. Implicit any is left to tsc strict (`noImplicitAny`). See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: use a precise type, or `unknown` plus an Effect Schema decode.
