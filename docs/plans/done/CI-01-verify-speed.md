# CI-01: faster verify and CI

## Measurements (tester, 2026-12-10, local)
- Cold `pnpm verify`: 2m52s (33 CPU-min). Warm: 17.8s, of which `trellis check` is 17.2s.
- Forced turbo steps: build 45s, typecheck 81s, lint 56s, test 90s. biome 0.3s, deps 1.1s.
- Slowest tests: core gate-contracts 61s, stack-ts rules 35s, core roundtrip 26s, gate static-live 22s, gate build-stage.live 9s.
- gate-image is already path-filtered; deps is too fast to matter. Both dropped from scope.

## Goal
Cut cold verify and CI time without checking less: every PR still runs every check.

## Constraints
- No reduction in what is checked; no seed or property-run changes that weaken GATE-01 determinism checks.
- ≤ 300 changed lines per task; `pnpm verify` green at the end.

## Risks
- Turbo cache inputs too narrow → a stale cached pass hides a failure. Inputs must include sources, configs, rule packages and the lockfile.
- Shrinking property runs lowers coverage; prefer removing repeated setup over fewer runs.

## Tasks
1. Slow tests: profile the 5 files above; share expensive setup (schema generation, builds, spawned tools) via `beforeAll` or fixtures. Target: none over 15s.
2. Typecheck: drop the duplicate `src` pass (typecheck src+test once via one tsconfig per package, build emits only). Target: typecheck under 45s forced.
3. Cache `trellis check`: make it a turbo task with explicit inputs (all package src, rules, `.trellis/`, lockfile). Target: warm verify under 5s.
4. CI cache key: key turbo cache on lockfile hash + branch, restore from main's latest, so PRs hit main's cache.

## Acceptance
- Cold verify and the forced step timings re-measured by the tester and reported in the PR.
- A deliberate rule violation still fails a warm `pnpm verify` (cache-invalidation check for task 3).

## Not in scope (needs your call)
- Affected-only PR runs (`--filter=...[origin/main]`): faster, but PRs would check less than main.
