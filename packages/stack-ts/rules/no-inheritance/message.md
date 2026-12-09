Do not use class inheritance.

Why: Behavior is composed from services and data, not inherited; only library base-class factories are allowed. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: compose instead of `extends Base`; for errors and tags extend a factory call such as `Data.TaggedError("X")<{...}>`.
