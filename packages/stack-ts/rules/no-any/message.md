Do not use `any`.

Why: the certified stack bans this form, see ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: use a precise type, or `unknown` plus an Effect Schema decode.
