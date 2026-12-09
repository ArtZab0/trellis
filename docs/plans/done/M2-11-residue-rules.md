# M2-11: residue rules (narrowed)

## Goal
Catch the leftovers an agent produces when it stops halfway. M2-06 doesn't already cover these.

## Decisions (human, 2026-12-09)
- **Taken:** empty function bodies, placeholder bodies and unresolvable imports.
- **Already covered elsewhere:** `.skip`/`.only` (M2-06 `no-focused-tests`) and TODO comments (M2-06 `comment-policy`).
- **Rejected,** with the reasons recorded in the stack-ts README:
  - unused new exports, which would need a dependency outside ADR-0009;
  - hardcoded values, which have no reliable syntactic signal.
- aislop (pinned `8b057f5`) and SlopCodeBench are used for rule ideas only, with no code copied, and are credited in the README.

## Rules
| id | engine | detection |
|---|---|---|
| `no-empty-function` | eslint | built-in `no-empty-function` (TS-aware variant `@typescript-eslint/no-empty-function`) |
| `no-placeholder-body` | ast-grep | a function whose only statement is `return;`, `return undefined;`, `return {} as $T`, `return [] as $T`, or a string literal containing "not implemented" / "TODO" (case-insensitive), e.g. `Effect.fail("not implemented")` / `Effect.die("TODO")` |
| `no-unresolvable-import` | dependency-cruiser | a `forbidden` rule with `to: { couldNotResolve: true }`. It is redundant with tsc in this repo, but catches hallucinated imports in projects without strict typecheck in the gate |

Scope is the stack-ts default. `no-unresolvable-import` uses the same scope and resolves against the project root.

## Acceptance criteria
- Every package passes `testRule` with bad and good fixtures, and has a message snapshot.
- The README lists the taken, covered and rejected candidates with reasons, and credits aislop and SlopCodeBench.
- `pnpm verify` passes.

## Tasks
1. The three rule packages, their fixtures and snapshots, and the README section.
