# @trellis/stack-ts

The certified TypeScript stack rule set (also enforced on this repo).

Rule packages live in `rules/<id>/`. `no-any` bans explicit `any` only; implicit any is left to
tsc strict (`noImplicitAny`).

## Residue rules

What an agent leaves behind when it stops halfway.

- Taken: `no-empty-function` (typescript-eslint; `private`/`protected` constructors and parameter properties are allowed), `no-placeholder-body` (a body that is only `return;`, `return undefined;`, `return {} as T` or `return [] as T`, and "not implemented"/TODO strings in `Effect.fail`, `Effect.die`, `Effect.dieMessage` and `new Error`; a one-expression `() => undefined` is not flagged), `no-unresolvable-import` (dependency-cruiser `couldNotResolve`).
- Already covered: `.skip`/`.only` by `no-focused-tests`, TODO comments by `comment-policy` (both M2-06).
- Rejected: unused new exports (needs a dependency outside ADR-0009); hardcoded values (no reliable syntactic signal).
- Ideas only, no code copied: aislop (scanaislop/aislop @ 8b057f5) and SlopCodeBench (SprocketLab/slop-code-bench @ de70a47).
