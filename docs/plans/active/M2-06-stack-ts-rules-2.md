# M2-06: stack-ts rules part 2 + RULES-05

## Goal
`packages/stack-ts/rules/` gains the rest of the ADR-0002 stack rules. Each one passes `testRule`, has a snapshot of its rendered message, and the suppression rules cannot be weakened (RULES-05).

## Decisions (human, 2026-12-09; ADR-0002 amendment M2-06)
- `let` is allowed only in `*.store.{ts,tsx}` files, and loops get no exception.
- `live/` barrels: no `export … from` a `live/` path outside `live/`.
- Ambient I/O outside `src/live/**`: Node built-ins, `fetch`, `Date.now()`, a `new Date()` with no arguments, `Math.random`, `process.env`.
- Schema at the boundary is syntactic: no `JSON.parse` and no `process.env` outside `src/live/**`.
- `no-suppressions` and `no-focused-tests` cover every TS file, tests included. RULES-05: any weakening is a load error.
- Engines are chosen by the architect: ESLint selectors where syntax is enough, dependency-cruiser for built-in imports, and the trellis engine for size, comments and suppression comments.

## Constraints
- Use the same package layout, message format (headline, Why with an ADR link, `Fix:`) and default scope as the M2-05 rules: `include: ["**/src/**/*.{ts,tsx,mts,cts}"]`, `exclude: ["**/*.{test,spec}.{ts,tsx,mts,cts}"]`. The rules that also exclude `**/src/live/**` say so below.
- Use only built-in ESLint rules (ADR-0018). Every selector is checked against ESLint's Linter before it's used.
- Out of scope: enabling the rules on this repo and fixing its violations (M2-08). This repo currently has about 6 `let`, 2 `live/` barrels, 2 non-live `JSON.parse` and 9 plain comments.

## Rules
| id | engine | detection | scope |
|---|---|---|---|
| `no-ambient-io` | eslint | `no-restricted-syntax`/`no-restricted-globals`: `fetch`, `Date.now()`, `NewExpression[callee.name="Date"][arguments.length=0]`, `Math.random`, `process.env` | default + exclude `**/src/live/**` |
| `no-node-builtins` | dependency-cruiser | forbidden `from` non-live `src/` to `dependencyTypes: ["core"]` (Node built-ins) | default + exclude `**/src/live/**` |
| `schema-at-boundary` | eslint | `JSON.parse` calls (`process.env` is already covered by no-ambient-io) | default + exclude `**/src/live/**` |
| `no-let-outside-stores` | eslint | `VariableDeclaration[kind="let"]` | default + exclude `**/*.store.{ts,tsx}` |
| `no-live-barrel` | eslint | `ExportNamedDeclaration[source.value=/(^|\/)live(\/|$)/]`, `ExportAllDeclaration[source.value=…]` | default + exclude `**/src/live/**` |
| `size-limits-file` / `-function` / `-complexity` / `-params` | trellis | `file-lines` 300, `function-lines` 60, `complexity` 10, `params` 4 | default |
| `comment-policy` | trellis | `comments` | default |
| `no-suppressions` | trellis | `suppressions`, all markers, no `allow` | `include: ["**/*.{ts,tsx,mts,cts}"]`, no exclude |
| `no-focused-tests` | eslint | `.only`, `.skip`, `.todo` on `describe`/`it`/`test`/`suite`, plus `xit`/`xdescribe`/`xtest`/`fit`/`fdescribe` | same as no-suppressions |

Size limits are four packages, because one package is one trellis check.

## RULES-05
- The loader in `@trellis/rules` keeps a short, fixed list of locked rule ids (`no-suppressions`, `no-focused-tests`) together with their required scope. Loading any of the following is a `RuleLoadError` with reason `locked-rule`:
  - a locked package with an `allow` in its config;
  - a `scope.exclude`, or a `scope.include` different from the required one;
  - a `baseline`;
  - a second package (from any rules dir) using a locked id.
- `loadRules` also rejects duplicate rule ids across dirs in general (`duplicate-id`). Each case is tested.

## Acceptance criteria
- **RULES-01** for every package above: bad and good fixtures cover each form listed in the table, and each package passes `testRule`.
- **RULES-05:** every weakening case is a load error, and each is tested.
- One message snapshot per rule, in the existing stack-ts snapshot suite.
- Scope tests:
  - `src/live/` is exempt where the table says so;
  - a `*.store.ts` file may use `let`;
  - `no-suppressions` and `no-focused-tests` fire in `*.test.ts`.
- `pnpm verify` passes.

## Tasks
1. RULES-05 in `@trellis/rules`: `locked-rule` and `duplicate-id`, with tests.
2. `no-ambient-io`, `no-node-builtins`, `schema-at-boundary`, `no-let-outside-stores`, `no-live-barrel`.
3. The four size-limits packages, `comment-policy`, `no-suppressions` and `no-focused-tests`.
