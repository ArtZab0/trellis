# M2-01: rule package loader + fixtures harness (`testRule`)

## Goal
`@trellis/rules` can load rule packages from disk with clear errors, and `testRule` proves a package's fixtures behave (bad fires, good stays silent) through a pluggable `Engine` interface that M2-02/M2-03 fill in.

## Decisions (human, 2026-12-09)
- `testRule` is built now against an `Engine` service interface and tested with a scripted fake engine. Real engines come in M2-02/M2-03.
- `Violation`, `RuleReport` and `Engine` are internal types of `@trellis/rules`. They become a CONTRACTS.md entry (with an ADR) only when the gate writes them into reports in M3.

## Constraints
- Dependency direction (docs/ARCHITECTURE.md): `rules` imports only `@trellis/core` and `@trellis/schema`; add both to `packages/rules/package.json`. No new third-party deps unless already allowlisted (ADR-0009); `minimatch` is allowed if scope matching is needed.
- Reuse the `RulePackage` schema and core's contract loading (`ruleContract`, `loadContract`). Do not write a second YAML parser. If core's rule discovery (`packages/core/src/project/project.ts:96`) needs to be shared, export it from core rather than copying it.
- AGENTS.md rules: Effect services for I/O (`FileSystem`), typed errors via `Data.TaggedError`, no throw/`any`/`as`/`!`, file ≤ 300 lines, fn ≤ 60.
- No contract or file-format changes. Out of scope: `runRules`, ratchets/rebaseline, `trellis rules` CLI, real engines, stack-ts rules.

## Interfaces (from docs/components/02-rules-and-certified-stack.md, narrowed)
- `Violation = { rule, file, line, col, message, fix? }`.
- `Engine = { id, run(rules, files): Effect<Violation[], EngineError> }`, provided as an Effect service keyed by engine id (a registry of engines), so `testRule` picks the engine named by `pkg.engine`.
- `loadRulePackage(dir)` → `LoadedRule { dir, pkg, fixtures: { bad: string[], good: string[] } }` or a `RuleLoadError`.
- `loadRules(dirs)` → all packages under each `dirs[i]/<id>/rule.yaml`, errors collected (not first-fail).
- `testRule(loaded)` → `RuleTestResult` listing each fixture file that failed (bad file with 0 violations; good file with ≥ 1), with the violations seen.

## Acceptance criteria
- **RULES-03** A package missing `bad/` or `good/`, or with an empty one, fails to load with a `RuleLoadError` naming the rule id, the missing directory and the fix ("add at least one fixture file under …"). Tested for: no bad/, no good/, empty bad/, empty good/.
- Also load errors (each tested): `rule.yaml` schema error (reuses core's LoadError: file, line, fix); `message.md` (the `message` path) missing; directory name ≠ `id`; `engine` with no registered engine is a `testRule` error, not a load error.
- Fixture paths are relative to the rule's directory; nested fixture files are found; listing order is sorted (deterministic).
- `testRule` with the fake engine: passes when every bad file has ≥ 1 violation and every good file has 0; reports each offending file otherwise; an `EngineError` surfaces as a typed failure.
- Harness API documented in `packages/rules/README.md` (short; how to write a rule package and run `testRule`).
- `pnpm verify` passes.

## Tasks
1. Types (`Violation`, `Engine`, engine registry service, errors) + `loadRulePackage` / `loadRules` with RULES-03 and the load-error tests, using fixture rule packages under `packages/rules/test/fixtures/`.
2. `testRule` + fake-engine tests + README harness docs.
