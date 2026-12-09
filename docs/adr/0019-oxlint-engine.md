# ADR-0019: The `oxlint` engine and vendored oxlint JS plugins

Status: Accepted (2026-12-09)

## Context
ADR-0015 accepted vendoring dmmulroy/anti-slop and adding an oxlint engine, but did not define the contract. At the pinned commit `63dbb09`, anti-slop is an **oxlint JS plugin**: custom TypeScript rule code, about 19 generic rules plus 5 Effect rules, run by oxlint 1.78.0 through `@oxlint/plugins` 1.78.0. It is MIT and contains an MIT ESLint Stylistic excerpt. It is not ESLint plugin code, so it can't run under the `eslint` engine, which ADR-0018 limits to built-in rules. Its own README says to prefer `cloudflare/oxlint-config` over anti-slop where that is enough.

## Decision
- **Contract:** `RulePackage.engine` gains `"oxlint"` (CONTRACTS §5, schema and generated JSON Schema). It stays `version: 1`, because this is pre-release (ADR-0017 version rule).
- **Config (engine-native, per ADR-0018):** JSON `{ rules: { "<oxlint rule id or plugin/rule>": [severity, ...options] } }`, the same shape as the `eslint` config. `"off"`/`0` is rejected, and every finding is reported under the Trellis rule id.
- **Plugins are not configurable:** a rule config can't name or load plugin code. The engine itself registers exactly the vendored plugins under `packages/stack-ts/vendor/<name>/`, pinned by commit, with each MIT notice in `packages/stack-ts/vendor/LICENSES.md`. Adding or updating a vendored plugin is a tier-3 change.
- **Runtime:** oxlint is a native CLI. The adapter lives in `packages/rules/src/live/oxlint.ts`, runs the pinned binary from `node_modules` through the Process service with JSON output, and has no network access. ADR-0009 is amended so `oxlint` and `@oxlint/plugins` (both exact `1.78.0`) may be runtime dependencies of `@trellis/rules` only. The lockfile must carry the platform bindings for every OS that CI and the gate image run on.
- **Vendored code** is excluded from this repo's typecheck, lint and stack rules. oxlint runs it as-is, and Node 26 strips the TypeScript types. Upstream targets TypeScript 7, and we run 6.0.3; any incompatibility is fixed in a patch file next to the vendored copy, not by editing upstream files in place.
- **Determinism:** the oxlint version is pinned, no config file is discovered (we always pass `-c` with a generated config and `--disable-nested-config`), the run uses one thread or sorts its output, and RULES-08 holds (byte-identical reports across 5 runs).

## Consequences and risks
- oxlint JS plugins are marked experimental upstream, so a minor oxlint upgrade can break them. The pin and the RULES-08 test catch this, and the upgrade is a deliberate PR.
- One more native binary in the gate image.
- Alternative considered: re-implementing the anti-slop rules as ast-grep or ESLint `no-restricted-syntax` rules. Many are purely syntactic, but that loses the upstream fixes and the autofix in `require-readable-spacing`, so it's kept as the fallback if the JS plugin API proves unstable.

## Amendments

- 2026-12-09 (M2-09): `@oxlint/plugins` 1.78.0 (exact) is also a runtime dependency of `@trellis/stack-ts`, because the vendored anti-slop plugins import it and Node resolves it from the vendor path. The stack pack (`@trellis/stack-ts`) exports the plugin list; the CLI builds engines with it.
