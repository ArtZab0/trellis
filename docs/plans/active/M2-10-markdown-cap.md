# M2-10: markdown-cap

## Goal
Markdown files exist only where the constitution or human ownership allows. Agent-writable markdown stays under the byte cap.

## Decisions (human, 2026-12-09)
- **Allowlist:** a `.md` file may exist only in:
  - `constitution.markdown.agentWritableGlobs` (today `docs/plans/**`, `docs/questions/**`, `{packages,apps,packs,tooling}/*/README.md`);
  - human-owned paths: root `*.md`, `docs/*.md`, `docs/adr/**`, `docs/components/**`, `.github/**`;
  - a rule package's `message.md` (`**/rules/*/message.md`).

  Anything else fails.
- **Cap:** only files matched by `agentWritableGlobs` are capped, at `maxBytesPerFile` (12,000 bytes today). Human-owned docs are uncapped.
- prototype-lane has moved to `LATER-PROTOTYPE-LANE`.

## Constraints
- The rule reads the constitution's `markdown` block. The trellis engine gets a new check, `markdown`, so it can read non-TS files. ADR-0018's `TrellisCheckConfig` `check` list gains `"markdown"`, which is a contract change. The human-owned paths and the message.md pattern go in the rule's config (`allow` globs), not in code.
- Reconcile `packages/cli/src/commands/templates.ts:57` with `.trellis/constitution.yaml:51`: both list `{packages,apps,packs,tooling}/*/README.md`.
- AGENTS.md rules. The rule lives in `packages/stack-ts/rules/markdown-cap/`, with the scope `**/*.md` minus `node_modules`, `dist` and fixtures.

## Acceptance criteria
- **RULES-09 (markdown half):**
  - bad fixtures: a stray `.md`, and an agent-writable file over the cap;
  - good fixtures: an allowed human doc of any size, a `message.md`, and an agent file under the cap.
- The cap value comes from the constitution, and a test changes it.
- `pnpm verify` passes. On this repo today the rule reports no stray files; the M2-08 run confirms it.

## Tasks
1. The trellis `markdown` check, plus the `TrellisCheckConfig` contract update (schema, CONTRACTS §5, ADR-0018 amendment) and the templates.ts fix.
2. The `markdown-cap` rule package, with fixtures and a snapshot.
