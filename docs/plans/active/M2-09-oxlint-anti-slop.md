# M2-09: oxlint engine + vendored anti-slop rules

## Goal
`@trellis/rules` gains an `oxlint` engine (ADR-0019). `packages/stack-ts` vendors anti-slop at `63dbb09`, unmodified, and wraps 19 of its rules as rule packages. RULES-08 holds.

## Decisions (human, 2026-12-09)
- **ADR-0019 (accepted):**
  - engine `oxlint`;
  - config `{ rules: { "<plugin>/<rule>": [severity, ...options] } }`;
  - plugins aren't configurable, so the engine registers only the vendored ones;
  - adapter at `packages/rules/src/live/oxlint.ts`;
  - `oxlint` and `@oxlint/plugins` pinned at exactly `1.78.0` (ADR-0009 amendment).
- **Enabled:**
  - 14 generic rules: every rule in `src/rules` except `require-safety-comment-for-type-assertion`, `no-chained-type-assertions`, `no-widen-then-assert` (all three redundant with `no-type-assertion`) and `no-shape-in-symbol-names`;
  - all 5 `anti-slop-effect` rules.
- SlopCodeBench is dropped: it has no static rules (docs/questions/M2-09.md).

## Constraints
- **Vendored code:** a verbatim copy of `src/` at `63dbb09` goes in `packages/stack-ts/vendor/anti-slop/`, together with the upstream LICENSE and an `UPSTREAM.md` giving the repo, the commit and the date fetched. `packages/stack-ts/vendor/LICENSES.md` lists anti-slop (MIT) and the ESLint Stylistic excerpt (MIT).
  - Vendored files are excluded from biome, tsc, ESLint, depcruise, the repo checks and the stack rules.
  - Any needed change goes in `vendor/anti-slop/patches/*.patch`, applied at build time, and never into the copied files. If there's no patch, there's no build step.
- **Fetching:** the implementer fetches the source once with network access, from the pinned tarball or a git checkout, and verifies the commit. Running the engine never touches the network.
- **Engine:**
  - Run `node_modules/.bin/oxlint` (exact pin) through the `Process` service, with:
    - a generated config file in a temp dir, holding `jsPlugins` paths to the vendored `index.ts` files and the rules from the decoded config;
    - `-c <tmp>`, `--disable-nested-config`, `--format json`, and `--threads 1` if that's supported;
    - the files passed explicitly.
  - Parse the JSON output with Effect Schema. Map each finding to a `Violation` under the Trellis rule id, using 1-based line/col and a root-relative path.
  - `decodeConfig` rejects severity `off`/`0`, plugin prefixes other than `anti-slop`/`anti-slop-effect`/built-in oxlint, and any `jsPlugins` or `plugins` key.
  - The engine's detail is empty, as with ESLint.
  - Before writing the adapter, confirm that the oxlint 1.78.0 CLI supports these flags and JS plugins on Node 26. If it doesn't, stop and report.
- **Determinism:** the output is sorted. RULES-08 is a test of 5 runs over the stack-ts fixtures that must produce byte-identical `serializeReport`.
- **Packages:**
  - one per rule, at `packages/stack-ts/rules/<rule-id>/`, using the upstream id without the plugin prefix and with `effect-` prepended for the Effect rules;
  - message.md: our own words plus an upstream credit line;
  - fixtures: bad covers the rule's README examples, good covers its documented allowed cases;
  - scope: the stack-ts default. `no-module-mocking` instead covers test files only (`**/*.{test,spec}.{ts,tsx,mts,cts}`).
- AGENTS.md rules apply to all our code.

## Acceptance criteria
- **RULES-08** (determinism over 5 runs), plus `testRule` passing for all 19 packages, each with a message snapshot.
- **Engine tests:**
  - every decodeConfig rejection;
  - a syntax error in an input becomes an `EngineError`;
  - a missing binary becomes an `EngineError`;
  - no network access;
  - no config discovery: an `.oxlintrc.json` planted in the root is ignored.
- The vendored tree matches upstream at `63dbb09` byte for byte, checked by a hash manifest test. LICENSES.md is complete.
- `pnpm verify` passes, and the lockfile carries the oxlint bindings for linux-x64 and darwin-arm64 at least.

## Tasks
1. The oxlint engine in `@trellis/rules`, the `"oxlint"` engine enum (schema, `pnpm gen`, CONTRACTS §5) and its tests. Use a tiny in-repo test plugin as the fixture, so this task doesn't depend on the vendored code.
2. The vendored anti-slop tree, LICENSES.md, the hash manifest test and the tool exclusions.
3. The 19 rule packages, their fixtures and snapshots, and the RULES-08 test.
