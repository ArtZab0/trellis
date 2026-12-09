import { Lang, type NapiConfig, parse } from "@ast-grep/napi";
import { Effect, type FileSystem, Option, Result, Schema } from "effect";
import { parse as parseYaml } from "yaml";
import {
  type Engine,
  EngineConfigError,
  EngineError,
  type LoadedRule,
  type Violation,
} from "../types.js";

type AstRule = NonNullable<NapiConfig["rule"]>;
type AstRules = NonNullable<NapiConfig["constraints"]>;

const isObject = (u: unknown): u is Record<string, unknown> =>
  typeof u === "object" && u !== null && !Array.isArray(u);

/** A plain object. ast-grep itself checks the rule's inner shape (see `trial`). */
const RuleObject = Schema.declare((u: unknown): u is AstRule => isObject(u));
const RuleMap = Schema.declare(
  (u: unknown): u is AstRules => isObject(u) && Object.values(u).every(isObject),
);

/** One ast-grep rule (ADR-0018): `id`, `message` and `severity` come from `rule.yaml`. */
const AstGrepConfig = Schema.Struct({
  language: Schema.Literals(["TypeScript", "Tsx"]),
  rule: RuleObject,
  constraints: Schema.optionalKey(RuleMap),
  utils: Schema.optionalKey(RuleMap),
});
type AstGrepConfig = typeof AstGrepConfig.Type;

const configError = (message: string) => new EngineConfigError({ message });
const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const readConfig = (text: string): Result.Result<AstGrepConfig, EngineConfigError> =>
  Result.try({
    try: (): unknown => parseYaml(text),
    catch: (cause) => configError(`not valid YAML: ${describeCause(cause)}`),
  }).pipe(
    Result.flatMap((raw) =>
      Result.mapError(Schema.decodeUnknownResult(AstGrepConfig)(raw), (e) =>
        configError(
          `not a valid ast-grep rule (needs language: TypeScript | Tsx, and rule): ${e.message}`,
        ),
      ),
    ),
  );

const toNapi = (c: AstGrepConfig): NapiConfig => ({
  rule: c.rule,
  ...(c.constraints === undefined ? {} : { constraints: c.constraints }),
  ...(c.utils === undefined ? {} : { utils: c.utils }),
});

/** Runs the rule over an empty file so ast-grep rejects a malformed rule at load time. */
const trial = (c: AstGrepConfig): Result.Result<void, EngineConfigError> =>
  Result.try({
    try: () => {
      parse(c.language === "Tsx" ? Lang.Tsx : Lang.TypeScript, "")
        .root()
        .findAll(toNapi(c));
    },
    catch: (cause) => configError(`ast-grep rejects the rule: ${describeCause(cause)}`),
  });

const decodeConfig = (text: string): Effect.Effect<void, EngineConfigError> =>
  Effect.fromResult(readConfig(text).pipe(Result.flatMap(trial)));

const langOf = (file: string): Lang => (file.endsWith(".tsx") ? Lang.Tsx : Lang.TypeScript);

const engineError = (message: string) => new EngineError({ engine: "ast-grep", message });

const toMatcher = (rule: LoadedRule): Result.Result<NapiConfig, EngineError> =>
  Option.match(rule.configText, {
    onNone: () => Result.fail(engineError(`rule ${rule.pkg.id}: has no config`)),
    onSome: (text) =>
      readConfig(text).pipe(
        Result.mapError((e) => engineError(`rule ${rule.pkg.id}: ${e.message}`)),
        Result.map(toNapi),
      ),
  });

const scan = (
  rule: LoadedRule,
  config: NapiConfig,
  file: string,
  text: string,
): Effect.Effect<ReadonlyArray<Violation>, EngineError> =>
  Effect.try({
    try: () =>
      parse(langOf(file), text)
        .root()
        .findAll(config)
        .map((node) => {
          const { start } = node.range();
          return {
            rule: rule.pkg.id,
            file,
            line: start.line + 1,
            col: start.column + 1,
            message: `${rule.pkg.id}: see ${rule.pkg.message}`,
          };
        }),
    catch: (cause) => engineError(`rule ${rule.pkg.id} failed on ${file}: ${describeCause(cause)}`),
  });

/** The ast-grep engine: one ast-grep rule per package, run through `@ast-grep/napi`. Files are read through `fs`. */
export const makeAstGrepEngine = (fs: FileSystem.FileSystem): Engine => ({
  id: "ast-grep",
  decodeConfig,
  run: (rules, files) =>
    Effect.gen(function* () {
      const configs = yield* Effect.forEach(rules, (rule) =>
        Effect.fromResult(toMatcher(rule)).pipe(Effect.map((config) => ({ rule, config }))),
      );
      const out: Violation[] = [];
      for (const file of files) {
        const text = yield* fs
          .readFileString(file)
          .pipe(Effect.mapError((e) => engineError(`cannot read ${file}: ${e.message}`)));
        for (const { rule, config } of configs)
          out.push(...(yield* scan(rule, config, file, text)));
      }
      return out;
    }),
});
