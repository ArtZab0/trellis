# @trellis/gate

The deterministic gate: stages, certificate.

Known limitation: a direct `Date.now`, `Math.random` or `fetch` in stage code is caught only by lint, not at run time (stage code is loaded from main per ADR-0008).

Findings: every stage turns tool output into repo-relative, ANSI-free findings through one module
(`src/stages/findings.ts`); its rule ids are `tool-exit` (non-zero exit with no finding) and
`tool-output` (zero exit, unreadable output). A workspace that cannot be read is a
`workspace-error` finding. The gate is stricter than `pnpm verify` on purpose: eslint and
dependency-cruiser warnings are findings and fail the stage.
