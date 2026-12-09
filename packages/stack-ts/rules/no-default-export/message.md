Do not use a default export.

Why: Named exports keep names stable across imports, search and refactors. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: use a named export, e.g. `export const x = ...` instead of `export default x`.
