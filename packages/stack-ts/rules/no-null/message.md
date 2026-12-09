Do not use `null`.

Why: Absence is `Option`, not `null`. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: use `Option.none()` / `Option.some(x)`, or `undefined` for an optional field.
