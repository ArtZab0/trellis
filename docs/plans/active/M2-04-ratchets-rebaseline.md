# M2-04: ratchets — content-hashed baselines + `trellis rules rebaseline`

## Goal
A rule can carry a `baseline.json`, which lists its existing violations. A run passes if it adds no violation beyond the baseline, and the count can only go down. `trellis rules rebaseline` shrinks baselines after violations are fixed.

## Decisions (human, 2026-12-09)
- **Location hash:** `sha256` over `rule id`, the file (root-relative, posix), the violating line with every whitespace run collapsed to one space and the ends trimmed, and the occurrence index of that normalized line among identical lines with violations of that rule in that file. Engines don't change. `Baseline.hash` stays plain text, so there's no contract change. The value is written as `sha256:<hex>`.
- **Governance:** rebaseline only ever removes locations and lowers `count`, so it ships in a normal PR. It never raises a count. Raising one means editing `baseline.json` by hand, which is tier 3 (`packages/stack-ts/rules/**` is already tier 3 in `.trellis/constitution.yaml`; project `rules/**` follows each project's constitution).
- **Previous baseline** = the `baseline.json` committed on the base branch, which is the file the run reads. RULES-04 is proven as a property over generated commit sequences.
- `RatchetResult` is internal to `@trellis/rules`, like `RuleReport`. No contract change.

## Constraints
- AGENTS.md rules. Reading a file to get a violation's line goes through `FileSystem`.
- Load-time checks on a baseline (a `RuleLoadError` with reason `invalid-baseline`):
  - `count === locations.length`;
  - `rule === pkg.id`;
  - hashes are unique.
- Out of scope: `trellis check` (M2-08), wiring baselines into the gate (M3), and the `trellis.yaml` field for enabling rules (M2-08).

## Interfaces
- `hashLocation({ rule, file, lineText, occurrence }) → string` (pure).
- `locate(report, root) → Effect<LocatedViolation[], …, FileSystem>`: reads each file once, normalizes lines and assigns occurrence indexes.
- `applyBaselines(located, rules) → RatchetResult[]`. Per rule: `{ rule, baselineCount, count, newViolations: Violation[], fixed: string[] (hashes no longer present), verdict: "pass" | "fail" }`. `fail` means there are new violations (any hash not in the baseline). A rule without a baseline has an implicit empty one.
- `rebaseline(located, rules, covered, present) → Baseline[]`: removes the fixed hashes, and the entries of files not in `present` (deleted or moved). It fails with `BaselineWouldGrow` if there are new violations, and never adds hashes.
- CLI: `trellis rules rebaseline [--root <dir>] [--rules <dir>[,<dir>...]]` (comma-separated; an empty value is an error), defaulting to the project's `rules/` plus `packages/stack-ts/rules` when present. It writes only the baselines that changed, prints the per-rule before → after counts, and exits non-zero on `BaselineWouldGrow`, naming the new violations.

## Acceptance criteria
- **RULES-04 (property-tested, fast-check):** generate a sequence of commits, each one adding, removing, moving or duplicating violating lines in files. At each step, run, and on pass optionally rebaseline. Then assert that a passing run's `count` is never greater than the previous baseline's, and that rebaseline never grows a baseline.
- The hash survives moving lines and edits to other lines, and changes when the violating line changes. Identical violating lines are counted separately. Each case is tested.
- Every load check on baselines is tested.
- CLI: an end-to-end test on a temp project covers shrink-only, no-op and refusal on growth. Output is deterministic.
- `pnpm verify` passes.

## Tasks
1. `@trellis/rules`: `hashLocation`, `locate`, `applyBaselines`, `rebaseline`, the load checks, the RULES-04 property test and the README section.
2. `trellis rules rebaseline` CLI command, with its e2e test.
