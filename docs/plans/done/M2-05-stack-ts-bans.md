# M2-05: stack-ts rules part 1 — ADR-0002 bans

## Goal
`packages/stack-ts/rules/` ships the ADR-0002 bans as rule packages: `any`, `as`, `!`, `throw`, `null` outside `live/`, class inheritance, enums and default exports. Each one passes `testRule`, and violation messages are rendered from `message.md` with the root-cause fix (RULES-06).

## Decisions (human, 2026-12-09; ADR-0002 amendment)
- Inheritance: `extends` is allowed only when the superclass is a call expression (Effect class factories such as `Data.TaggedError("X")`).
- `null`: banned in `src/**` outside `src/live/**`, as a type and as a value.
- `as const` is allowed. Default exports are banned in `src/**`.
- The rules live in `packages/stack-ts/rules/<id>/`, which is already tier 3. `@trellis/stack-ts` depends on `@trellis/rules`, as the dependency-cruiser config already allows.

## Constraints
- Prefer the eslint engine with built-in ESLint or typescript-eslint rules (ADR-0018). Use `no-restricted-syntax` selectors where no built-in fits. These rules need no type information, and the eslint engine has none.
- Scope for every rule: `include: ["**/src/**/*.{ts,tsx,mts,cts}"]` and `exclude: ["**/*.{test,spec}.{ts,tsx,mts,cts}"]`. Co-located tests are advisory (ADR-0011) and aren't held to the bans. The `null` rule also excludes `**/src/live/**`. Implicit `any` is left to tsc `strict`.
- AGENTS.md rules. Each `message.md` is short, says why (with an ADR-0002 link) and gives the fix, e.g. "return a typed error with `Effect.fail(new XError(...))`".
- Out of scope: `let` outside stores and `live/` barrel re-exports (now in M2-06), enabling the rules on this repo (M2-08), and baselines (M2-04).

## Rules (id → detection; the implementer confirms each built-in rule's behaviour)
| id | engine config |
|---|---|
| `no-any` | `@typescript-eslint/no-explicit-any` |
| `no-type-assertion` | `@typescript-eslint/consistent-type-assertions` `{ assertionStyle: "never" }`, after verifying it still allows `as const`. Otherwise use `no-restricted-syntax` on `TSAsExpression`/`TSTypeAssertion` excluding const. |
| `no-non-null-assertion` | `@typescript-eslint/no-non-null-assertion` plus `no-restricted-syntax` on definite assignment (`VariableDeclarator[definite=true]`, `PropertyDefinition[definite=true]`) |
| `no-throw` | `no-restricted-syntax` `ThrowStatement` |
| `no-null` | `no-restricted-syntax` `TSNullKeyword`, `Literal[raw="null"]` |
| `no-inheritance` | `no-restricted-syntax` `ClassDeclaration[superClass]:not([superClass.type="CallExpression"])` plus the same for `ClassExpression`, after checking how generic call superclasses (`Context.Tag("X")<A, B>()`) parse |
| `no-enum` | `no-restricted-syntax` `TSEnumDeclaration` |
| `no-default-export` | `no-restricted-syntax` `ExportDefaultDeclaration`, plus `ExportNamedDeclaration > ExportSpecifier[exported.name="default"]` |

## RULES-06: message rendering
- `@trellis/rules` renders a violation's `message` from the rule's `message.md`, replacing the placeholder in all engines.
- The first paragraph is the headline. The section that starts with `Fix:` is required, and a `message.md` without it is a load error (`missing-fix`).
- Rendering is deterministic: no paths or timestamps. It is snapshot-tested per stack rule.

## Acceptance criteria
- **RULES-01** (for these rules): every package passes `testRule`. `bad/` covers each banned form and `good/` covers each allowed form (`as const`, `extends Data.TaggedError("X")`, `extends Context.Tag("X")<…>()`, `null` inside `live/`, named exports).
- **RULES-06:** snapshot tests of the rendered messages, plus a load error for `message.md` without `Fix:`.
- A test loads all of `packages/stack-ts/rules` with `loadRules` and gets zero errors.
- `pnpm verify` passes. CI runs `testRule` for every stack rule, via a vitest suite in `@trellis/stack-ts`.

## Tasks
1. RULES-06 message rendering in `@trellis/rules` (replacing the placeholder in all four engines, adding `missing-fix`) + its tests.
2. The `@trellis/stack-ts` package setup (dependency, a test suite that loads every rule and runs `testRule`) + `no-any`, `no-type-assertion`, `no-non-null-assertion`, `no-throw`.
3. `no-null`, `no-inheritance`, `no-enum`, `no-default-export` + the snapshots.
