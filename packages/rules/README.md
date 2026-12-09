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
