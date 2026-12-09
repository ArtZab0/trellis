# ADR-0002: Certified stack v1 is TypeScript + Effect, and Trellis dogfoods it

Status: Accepted

## Decision
The first certified stack (`stack-ts-v1`) is:
- TypeScript strict + Trellis subset rules: no `any`, `as` (except `as const`), non-null `!`, `throw`,
  `null` in domain types, class inheritance, `let` mutation outside designated store modules,
  default exports, enums (use string literal unions), barrel re-exports of `live/`.
- **Effect** for all effects, typed errors (`Data.TaggedError`) and dependency injection (Layers).
  Real I/O is allowed only in `src/live/**`. Clock, Random, FileSystem, Http, Process, Db are services.
- Effect Schema at every boundary (HTTP, files, env, DB rows, queue messages).
- State with a lifecycle is a declared machine (XState-compatible definition object) and is checked.
- UI: React, no `useEffect`/`useLayoutEffect` in product code (allowed only in `packs/stack-ts-v1/framework`),
  state from stores and machines only, components only from the Trellis UI kit.
- Persistence: PostgreSQL via a typed query layer; migrations declarative, expand/contract only.

Trellis itself is written in this stack. Its own `.trellis/constitution.yaml` enforces it from M2.

## Why
Effect's typed errors and layers are what make "no crash paths" checkable by the compiler and let the
same code run under production, test and deterministic simulation unchanged.

## Consequences
- Contributors must learn Effect; the stack pack ships examples and agent skills for it.
- A Rust stack (`stack-rs-v1`) is future work if performance demands it (e.g. flagship A throughput).

## Amendments

- 2026-12-09 (M2-05, approved by the owner):
  - **Inheritance:** `extends` is allowed only for a call expression whose callee chain is rooted at `Data`, `Schema`, `Context` or `Effect` (Effect's class factories), plus the non-call `Data.Class`; matched by name, so aliased imports of these namespaces are flagged. `extends SomeClass` (an identifier or member) and other calls such as `mixin(Base)` stay banned. Approved by the owner, 2026-12-09.
  - **`null` in domain types:** this means every `null` (type or value) in `src/**` outside `src/live/**`, where external APIs hand it in. `live/` converts it to `Option`.
  - **`as const`** stays allowed. Every other `as` and `<T>x` assertion is banned.
  - **Default exports** are banned in `src/**`. Tool config files outside `src/` (e.g. `eslint.config.js`) are out of scope.
- 2026-12-09 (M2-06, approved by the owner):
  - **Store modules:** `let` is allowed only in files named `*.store.{ts,tsx}`. Every other `let` is banned, loop counters included.
  - **Barrel re-exports of `live/`:** a module outside `live/` may not re-export from a `live/` path (`export … from "./live/…"`). Layers are wired where they are used.
  - **Ambient I/O** outside `src/live/**` means: `node:`/Node built-in imports, `fetch`, `Date.now()`, a `new Date()` with no arguments, `Math.random`, and `process.env`.
  - **Schema at the boundary** is enforced syntactically for now: no `JSON.parse` and no `process.env` outside `src/live/**`. Code uses `Schema.parseJson`/`Schema.decode*`. HTTP handler and DB-row checks come with the first such code.
  - **Suppressions** (`no-suppressions`, `no-focused-tests`) apply to every TS file, tests included. Weakening either package (an `allow`, a `scope.exclude`, a narrowed `scope.include`, a baseline, or another package reusing its id) is a load error (RULES-05).
  - **Locks (RULES-05) are by canonical content:** a locked rule's engine, kind, tier, include and canonical config hash are fixed in `@trellis/rules`. Any difference is a load error, and changing a locked rule updates that record in the same reviewed commit. A missing locked rule is caught by `trellis check` (M2-08).
  - **`var` is banned with `let`**, under the same store-module exception.
  - **Ambient I/O includes the whole `process` global** outside `src/live/**`. Type-only imports of Node built-ins are allowed, since they do no I/O.
  - `Schema.parseJson` in the text above means Effect v4's `Schema.fromJsonString`.
- 2026-12-09 (M2-07, under the owner's standing approval of all M2 plans):
  - **Shipped stack rules exempt no directory by name** (`vendor/`, `framework/`, `ui-kit/`). Trellis's own framework, UI-kit and vendored code are exempted by this repo's project config instead.
  - **UI:** `useEffect`, `useLayoutEffect` and `useInsertionEffect` are banned in every form: named import, alias, or `React.` access. JSX intrinsic (lowercase) elements are banned outside the UI kit package. Fragments are allowed.
  - **Lifecycle state:** a union of three or more string literals that types a `status`/`state`/`phase`/`stage`/`step`/`lifecycle` field or alias (suffix match included) must be declared in a `*.machine.{ts,tsx}` module, which holds the XState-compatible definition object. Two-literal unions are not lifecycles.
