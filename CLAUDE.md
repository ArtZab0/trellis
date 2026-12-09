@AGENTS.md

# Claude notes (keep short; conventions learned go here, one line each)
- Specs for this repo live in `docs/plans/` (markdown is only allowed there, in `docs/questions/` and package READMEs), not `docs/specs/`.
- Open a PR only after implementation + review + fixes are done; implementer agents push branches, never PRs.
- The 2-parallel-subagent cap from the global CLAUDE.md is lifted for this repo (user, 2026-12-09); still avoid parallel agents editing the same files.
- PRs: merge yourself with a plain `gh pr merge --squash` once `verify` is green; never `--admin` (main enforces checks for admins too).
