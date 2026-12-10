# M3-03: classify stage with diff-intent v0 (GATE-04)

## Goal
Add a `classify` gate stage that computes the PR's tier as the maximum of the path tier and the feature tier (`core` `tierOf`). It then raises the tier, and never lowers it, for each diff-intent signal in `docs/components/03-gate-and-certificate.md`, recording one reason per signal.

## Decisions (proposed, 2026-12-09)
- **Diff source:** a `DiffSource` service is passed to `classifyStage(options)`. `StageContext` stays unchanged, so the contract does not change. The live implementation (`packages/cli/src/live/`) shells `git` through `Process`. `trellis gate --base <ref>` sets the base, which defaults to `merge-base HEAD origin/main`.
- **Diff model:** a list of `{path, status, baseText: Option, headText: Option}`. All signal detection is pure functions over this list.
- **Fixtures:** `packages/gate/test/fixtures/classify/<signal>/{base,head}/` trees. A helper builds the diff model from each pair. One live test makes a two-commit temp git repo.
- **Tier levels:** editing `tier2`/`tier3` globs (that is, `constitution.yaml` `paths`) raises to 3. Every other signal raises to 2.
- **Threshold/scope detection is semantic:** parse `trellis.yaml` and `constitution.yaml` at base and head with `schema`. A raised number under `gate.thresholds`, budgets or trends is a signal. So is a rule's `include` glob being removed or narrowed, or a rule being disabled.
- **Test weakening is textual for v0:** in test files, either the count of `it(`/`test(` drops or the count of `expect(`/`assert` drops. A deleted test file also counts.
- **Other signals:**
  - new entries in `package.json` dependencies, or any lockfile change;
  - a new file under `migrations/`;
  - a new `process.env.X` or `.env.example` key;
  - changed lines > `gate.thresholds.maxPrLines`, with generated files and fixtures excluded as in HANDOFF rule 6.
- **Verdict:** classify always passes when it can read the diff, and fails only on a diff/IO error. The summary is `{tier, reasons}`, where `reasons` is a `"; "`-joined string, because certificate summaries are scalars. The evidence bundle (M3-05) will carry `reasons[]` later.
- **Pipeline:** classify runs first in `liveGate()`.

## Constraints
Effect services only for I/O; no throw/as/any; files ≤ 300 lines; PRs ≤ 400 lines; no contract change.

## Acceptance criteria
- GATE-04: one fixture per signal (test-deletion, assertion-removal, suppression, threshold-raise, scope-narrow, tier-glob-edit, dependency-add, lockfile-change, migration-add, env-var-add, max-pr-lines). Each fixture yields the expected tier and a reason naming the signal. Tests are named `GATE-04 <signal>`.
- A no-signal fixture keeps the path/feature tier.
- No fixture can lower the tier: a property test checks that the result is ≥ `tierOf`.
- The live test runs on a temp git repo; `pnpm verify` is green.

## Tasks
1. `DiffSource` service, the diff model, and the live git implementation with a temp-repo test. (Can run in parallel with task 2.)
2. Pure signal detectors and their fixtures. Depends on the diff model types from task 1, so define those first.
3. The `classifyStage` factory: `tierOf` plus the detectors, then the summary. Wire it into `liveGate()` and add the `--base` flag.
4. Reviewer pass; fix the findings; move this plan to `done/`, mark the backlog entry done, open the PR.
