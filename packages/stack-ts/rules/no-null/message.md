Do not use `null`.

Why: Absence is `Option`, not `null`. See ADR-0002 (docs/adr/0002-certified-stack-v1.md). Untyped input must be decoded with Schema or converted in `src/live/` before non-live code sees it, because `x !== null` is banned outside `live/` too.

Fix: use `Option.none()` / `Option.some(x)`, or `undefined` for an optional field.
