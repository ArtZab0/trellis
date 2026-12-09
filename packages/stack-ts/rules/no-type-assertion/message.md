Do not use `as T` or `<T>x` type assertions (`as const` is allowed).

Why: the certified stack bans this form, see ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: parse the value with an Effect Schema, or narrow it with a type guard.
