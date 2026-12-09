# @trellis/rules

Rule package format, engine adapters, runner, ratchets, fixtures harness.

## Rule packages

A rule lives in `<root>/<id>/` and holds:

- `rule.yaml`: the manifest (`id` must equal the directory name).
- the `message` file named in the manifest.
- fixture files under the manifest's `fixtures.bad` and `fixtures.good` directories. Each
  needs at least one file; nested files count.

`loadRulePackage(dir)` loads one package; `loadRules(dirs)` loads every `<dir>/<id>/` and
collects all errors instead of stopping at the first. Load errors name the rule, the path
and the fix.

`loadRules` rejects a rule id defined twice across dirs (`duplicate-id`, naming both paths in sorted order; a copy that failed to load still counts). `no-suppressions` and `no-focused-tests` are locked by `lockedSpecs`: engine, kind, tier, include and the sha256 of the canonical config are fixed, and any difference, a `scope.exclude`, a baseline or a second package with the id is a `locked-rule` load error (RULES-05). Changing a locked rule updates `lockedSpecs` in the same reviewed commit.

## Testing a rule

`testRule(loaded)` runs the rule's engine over its fixtures. Every bad file must produce at
least one violation of the rule; every good file must produce none.

```ts
const loaded = yield* loadRulePackage("rules/no-throw");
const result = yield* testRule(loaded); // { rule, passed, failures }
```

Each entry in `failures` gives the fixture `file` (relative to the rule directory), what was
`expected` (`"violation"` or `"no-violation"`) and the `violations` seen.

`testRule` needs the `Engines` service: a map from engine id to `Engine`. A rule whose
`engine` is not in the map fails with `EngineNotRegistered`; an engine crash fails with
`EngineError`. Tests can supply a scripted fake `Engine` (see `test/test-rule.test.ts`).

A rule's `config` is decoded at load only if its engine is registered. Configs for engines that are not registered are not decoded at load, so callers must register every engine they plan to run.

## Messages

At load, `message.md` is parsed into `LoadedRule.message` (`{ headline, fix, body }`): the headline is the first paragraph collapsed to one line; the fix is the paragraph that starts with `Fix:` (prefix stripped, one line); the body is the remaining paragraphs. Paragraphs are separated by blank lines. A file with no headline, or no non-empty `Fix:` paragraph, fails with `missing-fix` (an empty headline is also `missing-fix`).

Engines emit only their own short, deterministic detail in `Violation.message` (the ESLint message, `<from> imports <to>` for dependency-cruiser, the WHY note for `comments`; empty for ast-grep and the other `trellis` checks). `runRules` and `testRule` compose the final text with `renderMessage`: `<headline> (<detail>) Fix: <fix>`, without the parentheses when there is no detail. So a violation read straight from an engine is not the final message. The text holds no paths or timestamps beyond what the engine detail names.

## Engines

Each engine reads the rule's `config` file in its own format (ADR-0018). Files an engine does not read are skipped silently. Every finding is reported under the Trellis rule id, with 1-based lines and columns (UTF-16 units). The message is rendered from the rule's `message.md` (see Messages).

- `eslint`: JSON `{ "rules": { "<id>": [severity, ...options] } }` with built-in ESLint and typescript-eslint rules. Reads `.ts .tsx .mts .cts`. Position is ESLint's report location.
- `ast-grep`: one ast-grep rule in YAML. Reads `.ts .tsx .mts .cts` (`language` may narrow it). Position is the start of the matched node.
- `dependency-cruiser`: JSON for one `forbidden` entry (`from`, `to`). Reads `.ts .tsx .mts .cts .js .mjs .cjs`. Position is the import specifier.
- `trellis`: JSON `{ "check", "max"?, "allow"? }`. Reads `.ts .tsx .mts .cts` with one TypeScript parse per file; a syntax error is an `EngineError`. `file-lines`, `function-lines`, `complexity` and `params` need `max` and report when a measure is above it (file at 1:1, functions where ESLint's `complexity` reports). `suppressions` flags directive comments (the body starts with the marker): `eslint-disable*`, `/* eslint <rule>: ... */`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `biome-ignore`, `oxlint-disable`, `trellis-ignore`, `istanbul|c8|v8 ignore`, `node:coverage`, `Stryker disable`, `jscpd:ignore-start|end`, `tslint:disable`, `deno-lint-ignore`; `allow` lists marker names (`eslint-config`, `istanbul-ignore`, ...). `comments` flags every other comment except a `WHY:` note citing an ADR, non-empty JSDoc on exported API (or inside `declare` modules), a leading license header (starts with `Copyright`, `(c)` or `SPDX-License-Identifier:`), triple-slash directives and shebangs; `allow` lists extra comment prefixes. Both report at the comment start and take no `max`.

`engines` is a `Layer<Engines, never, FileSystem>` that registers all four by id, so `runRules` and `testRule` need only `Layer.provide(engines, fileSystemLayer)`.

## Ratchets

A rule can name a `baseline.json` (CONTRACTS section 5) that lists its existing violations. At load it
must have `rule` equal to the id, `count` equal to the number of locations and unique hashes,
or the rule fails with `invalid-baseline`. It is exposed as `LoadedRule.baseline`.

- `runRules` returns a `RuleReport` with `covered`: per rule (sorted), the root-relative files the
  run passed to the rule's engine that are in the rule's scope. It is part of `serializeReport`.
- `locate(report, root)` reads each violating file once through `FileSystem` and hashes every
  violation: `hashLocation` is `sha256:<hex>` over the rule id, the root-relative file, the
  violating line (whitespace runs collapsed, ends trimmed) and the occurrence index of that line
  among identical violating lines of the rule in the file. Moving lines or editing other lines
  keeps hashes; changing the violating line changes its hash. CRLF, LF and CR files hash alike.
  A violation past the end of its file is `LineOutOfRange`; an unreadable file is `SourceUnreadable`.
- `applyBaselines(located, rules, covered, present)` gives one `RatchetResult` per rule: `baselineCount`,
  `count`, `newViolations`, `fixed` and `verdict`. A rule fails if any hash is not in its baseline;
  a rule without a baseline has an empty one. An entry is `fixed` if its file is not in `present` (the
  root-relative files that exist; a deleted or moved file), or if its file is in the rule's
  `covered` files (`report.covered`) and its hash is gone. Entries in present but uncovered files, and baselines of rules that did
  not run, are kept and still count, so a pass means `count <= baselineCount`.
- `rebaseline(located, rules, covered, present)` returns the shrunk baselines: fixed locations removed,
  `count` lowered, uncovered entries unchanged. It never adds a hash: new violations fail with
  `BaselineWouldGrow`. Raising a count is a hand edit of `baseline.json` (tier 3).
