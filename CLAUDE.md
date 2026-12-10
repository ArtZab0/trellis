@AGENTS.md

# Claude notes (keep short; conventions learned go here, one line each)
- Specs for this repo live in `docs/plans/` (markdown is only allowed there, in `docs/questions/` and package READMEs), not `docs/specs/`.
- Open a PR only after implementation + review + fixes are done; implementer agents push branches, never PRs. This replaces HANDOFF.md's "claim by opening a draft PR" step.
- The 2-parallel-subagent cap from the global CLAUDE.md is lifted for this repo (user, 2026-12-09); still avoid parallel agents editing the same files.
- Token budget: tasks ≤ 300 changed lines each; implementers iterate with `pnpm test --filter <pkg>` and run `pnpm verify` once at the end (output trimmed with tail).
- Review fixes: at most ~3 findings per fix agent; give each a fresh brief with file:line, not the whole review.
- Briefs name exact files/sections to read; agents work in place on the branch (no worktrees) unless editing in parallel.
- Suggest `/clear` after each merged task; send large diffs and logs to scout/tester for summaries, and read only short excerpts directly.
- PRs: merge yourself with a plain `gh pr merge --squash` once `verify` is green; never `--admin` (main enforces checks for admins too).
- Turbo filters need the scoped name: `pnpm test --filter @trellis/<pkg>` (bare `<pkg>` matches nothing).
- Run the final `pnpm verify` and CI-failure triage with the `tester` agent (haiku), not an implementer; implementers then get only the failing lines.
