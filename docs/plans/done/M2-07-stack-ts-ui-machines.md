# M2-07: stack-ts rules part 3 — UI and lifecycle machines

## Goal
`packages/stack-ts/rules/` gains the ADR-0002 UI and lifecycle rules: `no-use-effect-in-product`, `ui-kit-only` and `machine-for-lifecycle`.

## Decisions (architect, under the owner's standing approval of 2026-12-09; ADR-0002 amendment M2-07)
- **Shipped rules have no path loopholes.** As with `vendor/` in M2-09, the stack rules don't exempt `framework/`, `ui-kit/` or any directory by name. Trellis's own framework and UI kit code in `packs/stack-ts-v1` is exempted by this repo's project config (M2-08), not by the shipped rule.
- **`no-use-effect-in-product`:** bans `useEffect`, `useLayoutEffect` and `useInsertionEffect`. That covers named imports from `react`, `React.useEffect` member access, and an aliased import (`import { useEffect as e }`).
- **`ui-kit-only`:** bans JSX intrinsic elements, meaning any lowercase tag (`<div>`, `<button>`, `<svg>`) and JSX member/namespace intrinsics. Components come from the UI kit package, and fragments (`<>…</>`, `<Fragment>`) are allowed.
- **`machine-for-lifecycle`:** syntactic. A union of three or more string literals, declared outside a `*.machine.{ts,tsx}` file, is banned when it is either of these:
  - the type of a property or type alias named `status`, `state`, `phase`, `stage`, `step` or `lifecycle` (case-insensitive, also as a suffix such as `orderStatus`, `OrderState`);
  - such a union used inline as a property's type.

  The fix is to declare the states in a machine module (an XState-compatible definition object in `*.machine.ts`) and derive the type from it. Unions of exactly two literals stay allowed.

## Constraints
- **Engines:** ESLint built-ins first (`no-restricted-imports`, `no-restricted-properties`, `no-restricted-syntax`). Use ast-grep for `machine-for-lifecycle` if counting union members is expressible; probe that first. If neither engine can express ">2 members", stop and report. Don't add a trellis check, because that would be a contract change.
- Confirm the eslint engine parses JSX in `.tsx` files (typescript-eslint `ecmaFeatures.jsx`). If it doesn't, fix the engine so it does for `.tsx`.
- Use the default stack-ts scope. Packaging, messages and snapshots follow the M2-05 and M2-06 conventions.
- Out of scope: enabling the rules on this repo and checking machine definitions for XState shape (later, with the machine checker in `packages/spec`).

## Acceptance criteria
- **RULES-01:** bad and good fixtures cover every form listed above, including aliases, `React.` access, `<svg>`, fragments, two-literal unions, suffix names, and a `*.machine.ts` good file. Each package passes `testRule` and has a message snapshot.
- `pnpm verify` passes.

## Tasks
1. The three rule packages, with fixtures, snapshots and any eslint engine JSX fix.
