Do not use the non-null assertion `!`.

Why: the certified stack bans this form, see ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: model absence with `Option` and handle both cases, or narrow with a check.
