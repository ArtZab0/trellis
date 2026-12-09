# ADR-0018: Rule packages point to an engine-native config file

Status: Accepted (2026-12-09)

## Decision

- **New optional field.** `RulePackage` (CONTRACTS §5) gains `config?: string`, a path relative to the rule directory, like `message`. It stays `version: 1`: the field is optional, nothing has been released yet, and older `rule.yaml` files still parse.
- **The file uses the engine's own format, not a new Trellis format.** There is one exception, the `trellis` engine.
  - `eslint`: JSON `{ rules: { "<eslint or typescript-eslint rule id>": [severity, ...options] } }`. Only built-in ESLint and typescript-eslint rules are allowed. Custom ESLint plugin code is out of scope until a rule needs it.
  - `ast-grep`: one ast-grep rule in YAML (`language`, `rule`, optional `constraints`/`utils`). `id`, `message` and `severity` come from `rule.yaml`, not from this file.
  - `dependency-cruiser`: JSON for one `forbidden` rule entry (`from`, `to`, and so on). `name` is taken from the rule id.
  - `semgrep`: one semgrep rule in YAML, read when the semgrep adapter is built (deferred out of M2-03).
  - `trellis`: JSON `{ check: "file-lines" | "function-lines" | "complexity" | "params" | "comments" | "suppressions", ...limits }`. This one *is* a Trellis format, so it gets an Effect Schema in `@trellis/schema` and a generated JSON Schema.
- **Every violation is reported under the Trellis rule id.** An adapter maps every finding from its config back to the package `id`. One package therefore equals one rule, whatever the engine is doing underneath.
- **Parse at the boundary.** Each adapter decodes its config with Effect Schema at load time. A bad or missing config is a `RuleLoadError` (`invalid-config`) with a fix, not a runtime failure.
- **Engine rule options are not exposed to the project's own config.** `.trellis/trellis.yaml` can scope or baseline a rule but cannot override what is inside its `config`. RULES-05 relies on this.

## Why

Before this, `rule.yaml` named an engine but gave it nothing to run, so no adapter could exist. Engine-native files let rule authors reuse what they already know and copy existing rules. They also save Trellis from building its own pattern language on top of four. A single optional path field keeps the contract change small. The one real new format (`trellis` checks) is schema-defined like every other contract.

ADR-0009 is amended at the same time: the engines become runtime dependencies of `@trellis/rules`.

## Amendments

- 2026-12-09: `scope.include` must hold at least one glob. A rule with an empty `include` matches no file and never fires, yet its fixtures still pass `testRule` (which skips scope), so it would look green while protecting nothing. Pre-release, so `RulePackage` stays `version: 1` (ADR-0017 version rule). `exclude` stays optional and may be empty.
- 2026-12-09 (M2-10): the `trellis` engine gains the check `markdown`, the only one that reads non-TypeScript files (`.md` only). Config `{ check: "markdown", max, allow, capped }`: `max` is a byte cap (UTF-8), `allow` (non-empty) lists globs where a `.md` file (also `.markdown`, any case) may exist, `capped` lists globs of files held to `max`. Globs match paths relative to the run root. A file matching no `allow` glob, or matching `capped` and over `max`, is a violation at 1:1. `capped` is rejected for every other check. The rule's config carries the constitution's `markdown` values; a test asserts they match so drift is caught.
- 2026-12-09 (M2-08, under the owner's standing approval of all M2 plans): the project config's optional `rules` block holds `dirs` (rule package dirs, relative to root; default `[rules]`) and `exclude` (project-wide path globs removed from every rule's run, locked rules included). This is how a project "scopes" rules. There are no per-rule overrides; baselines stay in the rule packages. Because `.trellis/trellis.yaml` is protected, widening `exclude` is a human-reviewed change, and `trellis check` prints the active excludes.
