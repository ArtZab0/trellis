Do not use the non-null assertion `!` or definite assignment `x!: T`.

Why: Both silence the checker about absence. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: model absence with `Option` and handle both cases, or narrow with a check; initialise fields in the constructor.
