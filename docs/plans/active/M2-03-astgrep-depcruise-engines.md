# M2-03: engine adapters — ast-grep + dependency-cruiser

## Goal
Rule packages with `engine: ast-grep` or `engine: dependency-cruiser` run through `runRules` and pass `testRule` with real engines.

## Decisions (human, 2026-12-09)
- Semgrep is deferred to backlog `LATER-SEMGREP` and gets built when the first rule needs dataflow matching.
- Both engines run in-process through their Node APIs: `@ast-grep/napi`, and dependency-cruiser's `cruise`. They are allowed as runtime dependencies of `@trellis/rules` by the ADR-0009 amendment in ADR-0018. dependency-cruiser is pinned to 18.7.2, the version the root already uses. `@ast-grep/napi` is pinned to one exact version.
- Config comes from `RulePackage.config` in the engine's own format (ADR-0018): one ast-grep rule as YAML, one dependency-cruiser `forbidden` rule as JSON.

## Starts after
M2-02 task 1 is merged (schema `config`, `Engine.decodeConfig`, `runRules`/`RuleReport`). After that, M2-03 runs in parallel with M2-02 tasks 2–4 in a separate worktree.

## Constraints
- `ast-grep` goes in `packages/rules/src/engines/ast-grep.ts`. It reads files through `FileSystem` and passes the text to `parse(Lang.TypeScript | Lang.Tsx, text)`, so it does no I/O of its own.
- dependency-cruiser's `cruise` reads the disk and resolves modules itself, so that adapter goes in `packages/rules/src/live/dependency-cruiser.ts` and is exposed as a Layer. Tests run it on real fixture directories.
- Every finding is reported under the Trellis rule id. ast-grep line and column are 0-based and get converted to 1-based to match `Violation`.
- Same AGENTS.md and determinism rules as M2-02.
- Out of scope: semgrep, ast-grep `fix` rewrites and codemods, and dependency-cruiser options beyond one `forbidden` rule plus a `tsConfig` path.

## Acceptance criteria
- **RULES-02** Byte-identical `RuleReport` JSON across 5 runs for each engine, with the input file order shuffled.
- One sample rule each under `packages/rules/test/fixtures/engines/`, passing `testRule`:
  - ast-grep: ban `new Date()` outside `live/`.
  - dependency-cruiser: forbid `src/` importing `test/`.
- A bad config (ast-grep YAML missing `rule`, dependency-cruiser JSON missing `from`/`to`) fails to load with `invalid-config`.
- dependency-cruiser reports a violation on the importing file and line. A test covers a cycle-free forbidden import across two fixture files.
- `pnpm verify` passes.

## Tasks
1. ast-grep adapter + sample rule + config decode + RULES-02 test.
2. dependency-cruiser live adapter + sample rule + config decode + RULES-02 test + README section on the engines.
