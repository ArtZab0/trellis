# M3-02: Stages static, stack-rules, unit, build

## Goal
Give `trellis gate` its first real stages, `static`, `stack-rules`, `unit` and `build`, each wired to the tools this repo already uses. Each stage has fixtures that make it pass and fixtures that make it fail. Once this lands, `trellis gate` on this repo runs these four stages and exits 0 while main is green. The stages not shipped yet stay `skipped: not-in-pipeline`.

## Decisions (owner, 2026-12-09)
- **ToolRunner service.** `GateServices` gains `ToolRunner`, and stages run external tools only through it. Each run is described by `{ tool: PinnedTool, args, cwd }`. `PinnedTool` is an allowlist: `tsc`, `eslint`, `depcruise`, `vitest` and `turbo`. Every run gets a clean environment (PATH only), no shell and a timeout, and returns `{ exitCode, stdout, stderr }`.
  - The live implementation goes in `gate/src/live/tool-runner.ts`, using `execFile` as `rules/src/live/oxlint-process.ts` does.
  - Tests use a scripted fake.
  - A tool that is missing or times out is a typed `ToolError`. The runner records it as a stage failure with rule `tool-error`. It is not a crash.
- **`static`** runs `tsc --noEmit`, eslint and depcruise, which is what `pnpm verify` checks today minus tests, build, biome and `trellis check`.
- **`stack-rules`** calls `@trellis/rules` as a library, the same path `trellis check` uses (`loadRules`, `runRules`, `applyBaselines`). It spawns no process. Every violation becomes a finding.
- **`build`** runs `turbo run build` with outputs going to a temp directory. `ToolRunner` creates the directory, passes it to the tool, and deletes it afterwards. The stage's FileSystem stays read-only, and the project tree is never written.
- **`unit`** runs every test with `vitest run`. A test run per changed package can come with classify (M3-03).

## Design
- **Output becomes findings.** Each stage parses its tool's machine-readable output (tsc `--pretty false`, eslint `-f json`, depcruise `--output-type json`, vitest `--reporter=json`) into `Finding { message, file, line, rule }`. Paths are relative to the repo.
  - Only stable fields are kept. Durations, timestamps, absolute paths and ANSI colour codes are dropped, so the same commit gives the same findings and therefore the same `reproHash`.
  - Findings are sorted (file, line, rule, message) before shaping.
- **Exit codes and findings must agree.** A tool that exits non-zero with no parsed finding still fails the stage, with a single finding that holds the last 20 stderr lines, control characters stripped. A tool that exits 0 but reports findings fails too.
- **Inputs.** Each stage's `inputs` are digests of what it reads: the lockfile, the tool's config file(s) and the stage's own pinned tool versions from `package.json`. Source digests come later with the evidence bundle (M3-05).
- **Pipeline.** In `cli/src/live/gate.ts`, the default stage list becomes `[static, stack-rules, unit, build]`, in StageName order. The runner's existing ordered merge handles everything else.
- **`gate` dependencies** gain `@trellis/core` and `@trellis/rules`, which ARCHITECTURE allows.

## Constraints
- AGENTS.md rules apply. No I/O outside `src/live/`. Files ≤ 300 lines, functions ≤ 60.
- No stage writes inside the repo. Only ToolRunner's temp directory is writable.
- Determinism: running the gate twice on the same commit gives the same `reproHash`. A test checks this on a fixture project using the live runner.

## Acceptance criteria
- **Fixtures.** Each stage has a pass and a fail fixture: a tiny project under `packages/gate/test/fixtures/<stage>/{pass,fail}/`. Each fail fixture fails for the reason its stage checks:
  - `static`: a type error, a lint error and a forbidden import.
  - `stack-rules`: an `any`.
  - `unit`: a failing assertion.
  - `build`: a build error.

  Fixture tests run the live ToolRunner. Fixtures are excluded from `trellis check` via the existing `**/fixtures/**` exclude.
- **Parser tests.** These use recorded tool outputs and the fake runner. They cover normal output, empty output, a non-zero exit with no findings, garbage output, a timeout and a missing tool.
- **Determinism.** Running the gate twice on the pass fixture gives an identical `reproHash`. Findings from the fail fixture contain no absolute paths, ANSI codes or durations.
- **This repo.** `pnpm trellis gate` on main exits 0, runs those 4 stages and skips the rest as `not-in-pipeline`. `pnpm verify` stays green.
- **Timing.** The PR description includes the gate's wall-time on this repo, from the CLI output (GATE-07 reports it, it doesn't gate on it).

## Tasks
1. ToolRunner: the service, `ToolError`, `PinnedTool`, the live `execFile` implementation with temp-directory handling, and the fake. Add it to `GateServices` in `runStage`.
2. `stack-rules` and `static` stages, with their parsers, fixtures and tests.
3. `unit` and `build` stages, with their parsers, fixtures and tests.
4. Default pipeline in the CLI live wiring, the determinism test, and a run on this repo with its timing.

Task 1 comes first. Tasks 2 and 3 can then run in parallel because they touch separate files. Task 4 is last. A reviewer checks everything before the PR.
