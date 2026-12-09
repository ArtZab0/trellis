Markdown is only allowed in approved places, and agent-written markdown has a size cap.

Why: Prose outside the approved paths is unreviewed and drifts. Files under the constitution's `markdown.agentWritableGlobs` are held to `markdown.maxBytesPerFile`, so plans and questions stay short. Human-owned docs (root `*.md`, `docs/*.md`, `docs/adr/`, `docs/components/`, `.github/`) and rule `message.md` files are uncapped.

Fix: move the file to `docs/plans/`, `docs/questions/` or a package README, or delete it; if it is over the cap, shorten it or split it.
