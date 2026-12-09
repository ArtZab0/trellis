Do not `throw`.

Why: the certified stack bans this form, see ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: return a typed error with `Effect.fail(new XError(...))`, where XError extends `Data.TaggedError`.
