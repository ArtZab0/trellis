# M2-08: `trellis check` + this repo on its own stack (RULES-07)

## Goal
`trellis check` runs the project's rules, and on this repo it is green with zero baselines. That's the M2 exit criterion: a `// eslint-disable` added anywhere fails it.

## Decisions (architect, under the owner's standing approval of 2026-12-09; ADR-0018 amendment M2-08)
- **Contract:** `TrellisConfig` gains an optional `rules` block (CONTRACTS §1; schema plus `pnpm gen`). It stays at version 1 (pre-release).
  ```yaml
  rules:
    dirs: [packages/stack-ts/rules]   # rule package dirs, relative to root; default [rules]
    exclude: [packages/stack-ts/vendor/**, "**/test/fixtures/**", "**/fixtures/**"]  # project-wide path excludes
  ```
  - `exclude` applies to every rule, locked ones included. That's the only way fixtures (which hold deliberate violations) and vendored code leave the run. Because the file is protected (tier 3), widening `exclude` is a human-reviewed change, and `check` prints the active excludes in its output.
  - There are no per-rule overrides (YAGNI). Ratchets keep living in the rule packages' `baseline.json`.
- **`trellis check [--root <dir>] [--json]`:**
  - It loads `.trellis/trellis.yaml`, then loads the rules from `rules.dirs` (`loadRules`).
  - It walks the files with the rebaseline walker, now shared, and applies `rules.exclude`.
  - It runs `runRules`, applies baselines, and checks that every id in `lockedRuleIds` is loaded. A missing one is a failure that names the id.
  - Output is one line per violation, `file:line:col rule message`, sorted, followed by a summary. `--json` prints `serializeReport`.
  - Exit codes: 0 when clean, 1 on violations or a missing locked rule, 2 on config, load or engine errors.
- **Determinism fix (RULES-02 across machines):** replace `localeCompare` in every engine and in `runRules` ordering with plain code-unit comparison.
- **This repo:**
  - Add `.trellis/trellis.yaml`. It's protected, an owner-approved addition. Its stack, adapters and gate fields mirror `trellis init`'s template.
  - `rules.dirs` is `[packages/stack-ts/rules]`.
  - `rules.exclude` covers the vendored anti-slop tree, test fixtures, and the stack pack's own framework and UI kit paths once they exist.
  - `tooling/*/src` stays in scope: its I/O moves into `src/live/`.
- **Dedupe:** remove `node-builtins-only-in-live` and `no-unresolvable` from `.dependency-cruiser.cjs`, since the stack rules cover them. ESLint `strictTypeChecked` stays as is: it's type-aware and its overlap with no-any and no-non-null-assertion is harmless.
- **CI:** `pnpm verify` gains `pnpm trellis check` as its last step, so CI fails on any violation.

## Constraints
- AGENTS.md rules apply. Violations are fixed for real, by refactoring, never by suppressing or baselining. RULES-07 requires zero baselines.
- Where a fix needs a design choice (e.g. `class … extends` that isn't an Effect factory, `null` from an external API outside `live/`), follow the ADR-0002 amendments. Anything they don't cover goes in `docs/questions/M2-08.md` and is decided by the architect.
- The M2-07 and M2-09 rules join the run as they merge. The final task runs after both are on main.

## Acceptance criteria
- **RULES-07:** `pnpm trellis check` on this repo exits 0, there are no `baseline.json` files, and a planted `// eslint-disable-next-line` in any `src` file makes it exit 1. That last one is a test using a temp copy.
- Tests:
  - CLI tests for the output format, the exit codes, `--json`, the excludes and a missing locked rule;
  - a schema test for the `rules` block;
  - a determinism test of the ordering with non-ASCII paths and messages.
- `pnpm verify` (now including `check`) passes.

## Tasks
1. The contract (`rules` block, ADR-0018 amendment, CONTRACTS, gen), the shared file walker, `trellis check`, the localeCompare fix, and tests. Not yet enabled in `verify`.
2. Add `.trellis/trellis.yaml` and fix all violations of the current 24 stack rules in `packages/rules`, `packages/schema` and `packages/core`.
3. Fix the violations in `packages/cli`, `packages/github`, `apps/*`, `packs/*` and `tooling/*`, and remove the duplicated depcruise rules.
4. Once M2-07 and M2-09 are on main: fix their rules' violations, add `trellis check` to `pnpm verify`, and mark M2 done.
