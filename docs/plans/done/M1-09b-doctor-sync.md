# M1-09 (2/2): `trellis doctor` and `trellis github sync`

## Goal
Expose the settings logic from #34 (`desiredSettings`, `findDrift`, `applySettings` in `packages/github/src/settings/`) as two CLI commands, closing M1-09 (CLI-02, CLI-03) and the M1 exit test.

## Constraints
- Follow AGENTS.md: Effect services for all I/O (env, git, `gh`, HTTP only under `packages/cli/src/live/`), no throw/`any`/`as`/`!`, file ≤ 300 lines, function ≤ 60.
- Use the existing `defineCommand` / `Report` / `--json` plumbing in `packages/cli/src/registry.ts`. Exit codes: 0 ok, 1 drift, 2 usage/config error.
- Commands get a `CodeHostShape` through `connectHost(context, args.repo)` (an optional `connect` on the command `Context`), because the host depends on `--repo` and `init` must not need a token. The live connector (`connectGitHub`, `githubCodeHost`) lives in `live/`. Tests pass a `recordedFake`.
- No contract or file-format changes. No `doctor --fix` (sync is the only fixer); the gap is recorded in `docs/questions/M1-09.md`.
- Repo: `--repo owner/name`, else parsed from the git `origin` remote (https and ssh forms). Token: `GITHUB_TOKEN`, else `gh auth token`. Neither found → `ConfigError` (exit 2) naming both options.

## Acceptance criteria
- **CLI-02** `trellis doctor`:
  - loads the project (`loadProject`); a config `LoadError` is reported and exits 2;
  - otherwise runs `findDrift` and lists each drift (kind, name, what differs, whether `sync` can fix it); exits 1 if any drift, 0 if none;
  - fake-`CodeHost` tests cover each drift kind: ruleset, required check, label, CODEOWNERS, app permissions.
- **CLI-03** `trellis github sync`:
  - runs `applySettings` and lists what was created/updated; reports unfixable drift (app permissions) as a warning with exit 1;
  - a second run against the same fake makes no write calls (asserted on recorded `Call`s).
- Repo/token resolution is unit-tested (flag beats remote; https and ssh remotes; env beats `gh`; missing → exit 2).
- `--json` output for both commands is snapshot-tested.
- Live exit test `packages/cli/test/live/doctor-sync.live.ts` runs in the existing manual `codehost-live` workflow against the scratch repo: sync → doctor exits 0 → change the ruleset via `CodeHost` → doctor exits 1 naming the ruleset → sync → doctor exits 0. Not part of `pnpm verify`; the human triggers it.
- `tasks/backlog.yaml`: M1-08 and M1-09 marked `done`.
- `pnpm verify` passes.

## Tasks
1. Repo + token resolution service and its live layer in `packages/cli` (+ tests).
2. `trellis doctor` command + fake-`CodeHost` tests (CLI-02).
3. `trellis github sync` command + idempotence tests (CLI-03); register both in `commands.ts`.
4. Live exit test + hook it into the `codehost-live` workflow; `docs/questions/M1-09.md`; backlog update.
