Do not use `useEffect`, `useLayoutEffect` or `useInsertionEffect`, however they are reached: a named import from `react`, an aliased import, `React.useEffect`-style member access, destructuring from `React`, a re-export, or `export * from "react"`.

Why: Effects in components hide state transitions and ordering bugs; UI state comes from stores and machines, and side effects run as Effect services. See ADR-0002 (docs/adr/0002-certified-stack-v1.md).

Fix: derive the value during render, read it from a store (`*.store.ts`) or a machine, or move the side effect into an Effect service. Subscriptions belong in a store or in the UI kit, not in product code.
