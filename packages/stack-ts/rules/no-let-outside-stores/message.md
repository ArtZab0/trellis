Do not declare variables with `let` or `var` outside `*.store.ts` and `*.store.tsx` files.

Why: Mutable state belongs in designated store modules; elsewhere values are `const`. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: use `const` and `for...of`, `map`/`reduce`, or recursion; if you need state, put it in a `*.store.ts` module.
