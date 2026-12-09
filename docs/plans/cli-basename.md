# cli: export and test `basename`

## Goal
Give the default project name logic in `trellis init` direct unit tests.

## Constraints
- Behaviour must not change. `basename` is used once, at `packages/cli/src/commands/init.ts:95`.
- Follow the repo rules in AGENTS.md: no throw, `any`, `as` or `!`.
- Test-only change plus one `export` keyword. No new dependencies.

## Acceptance criteria
- `basename` is exported from `packages/cli/src/commands/init.ts`, with a one-line doc comment.
- `packages/cli/test/basename.test.ts` (vitest) covers these inputs:
  - `/home/u/my-app` → `my-app`
  - `/home/u/my-app/` → `my-app`
  - `my-app` → `my-app`
  - `/` → `project`
  - `""` → `project`
- `pnpm test --filter @trellis/cli` passes.
- `pnpm verify` passes, or any failure in it existed before this change.

## Tasks
1. Export the helper, add the doc comment, add the test file, then run the tests and `pnpm verify`.
