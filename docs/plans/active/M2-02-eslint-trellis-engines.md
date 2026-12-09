# M2-02: engine adapters — eslint + trellis-native

## Goal
Rule packages with `engine: eslint` or `engine: trellis` actually run. `runRules` turns a set of loaded rules and files into a deterministic `RuleReport`.

## Decisions (human, 2026-12-09)
- Rule config comes from `RulePackage.config`, a path to a file in the engine's own format (ADR-0018, accepted).
- ADR-0009 is amended so the engine libraries may be runtime dependencies of `@trellis/rules` only, pinned to the root versions (eslint 10.14.0, typescript-eslint 8.72.2, typescript 6.0.3).
- ESLint runs in-process through its Node API. The trellis-native engine uses the TypeScript compiler API.
- RULES-05 moves to M2-06. M2-02 builds the engine-side checks only, with one sample rule each.
- `Violation`, `RuleReport` and `Engine` stay internal to `@trellis/rules` (contract + ADR in M3).

## Constraints
- Engines go in `packages/rules/src/engines/<id>.ts` (ARCHITECTURE.md:9). Files are read through the `FileSystem` service and engines get text (`ESLint#lintText`, `ts.createSourceFile`), so they do no I/O of their own and nothing new goes in `src/live/`.
- AGENTS.md rules: no throw/`any`/`as`/`!`, typed errors, file ≤ 300 lines, fn ≤ 60, complexity ≤ 10.
- Determinism: output is sorted by (file, line, col, rule, message), paths are relative to the run root, and nothing depends on time, environment or the order files are listed in.
- Out of scope: ratchets and baselines (M2-04), the real stack-ts rule packages (M2-05/06), the `trellis check` CLI (M2-08), custom ESLint plugin code.

## Interfaces
- `RulePackage.config?: string` in `@trellis/schema`. CONTRACTS.md §5 is updated and `pnpm gen` is rerun.
- `TrellisCheckConfig` (schema): `{ check: "file-lines" | "function-lines" | "complexity" | "params" | "comments" | "suppressions", max?: number, allow?: string[] }`.
- The loader decodes `config` when present. A missing or invalid config is a `RuleLoadError` with reason `invalid-config`. The engine validates its own config shape through a `decodeConfig` hook on `Engine`.
- `runRules(rules, files) → Effect<RuleReport, EngineError | EngineNotRegistered>`, which groups rules by engine and calls each engine once. `RuleReport = { violations: Violation[] (sorted), rules: string[] (sorted) }`, serialized as canonical JSON.

## Acceptance criteria
- **RULES-02** For each engine: the same fixture repo plus the same rules give byte-identical `RuleReport` JSON across 5 runs. The test also shuffles the input file order.
- One sample rule package per engine/check under `packages/rules/test/fixtures/engines/` passes `testRule`. That is eslint (e.g. `no-explicit-any` through typescript-eslint) plus all six trellis checks.
- Trellis checks match the AGENTS.md limits when configured with them (file ≤ 300, fn ≤ 60, complexity ≤ 10, params ≤ 4). Complexity is cyclomatic, counted the way ESLint's `complexity` rule counts it, and a test checks that both give the same number on a shared fixture.
- `suppressions` finds `eslint-disable*`, `@ts-ignore`, `@ts-expect-error`, `biome-ignore` and `// trellis-ignore`. `comments` allows only `WHY:` with an ADR link, public-API doc comments and license headers.
- A bad config fails to load with `invalid-config`, tested per engine.
- `pnpm verify` passes.

## Tasks
1. **(Own PR, merged before task 2 and before M2-03 starts.)** `RulePackage.config` + `TrellisCheckConfig` schema + `pnpm gen` + CONTRACTS.md §5. Loader `invalid-config` with the `Engine.decodeConfig` hook. `runRules` + `RuleReport` + the determinism harness, tested with the fake engine.
2. eslint adapter + sample rule + RULES-02 test.
3. trellis engine: `file-lines`, `function-lines`, `complexity`, `params` + sample rules.
4. trellis engine: `comments`, `suppressions` + sample rules + README section on the engines.
