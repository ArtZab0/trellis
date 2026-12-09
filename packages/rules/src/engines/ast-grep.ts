import { Lang, type NapiConfig, parse } from "@ast-grep/napi";
import { Effect, FileSystem, Option, Predicate, Result, Schema } from "effect";
import { parse as parseYaml } from "yaml";
import { isJsonObject } from "../json-object.js";
import {
  type Engine,
  EngineConfigError,
  EngineError,
  type LoadedRule,
  type Violation,
} from "../types.js";

type AstRule = NonNullable<NapiConfig["rule"]>;

type AstRules = NonNullable<NapiConfig["constraints"]>;

const RuleObject = Schema.declare((u: unknown): u is AstRule => Predicate.isObject(u));

const RuleMap = Schema.declare(
  (u: unknown): u is AstRules =>
    Predicate.isObject(u) && Object.values(u).every(Predicate.isObject),
);

// WHY: the rule's inner shape is ast-grep's own language; only `language`, `rule`, `constraints` and `utils` are allowed (ADR-0018).
const AstGrepConfig = Schema.Struct({
  language: Schema.optionalKey(Schema.Literals(["TypeScript", "Tsx"])),
  rule: RuleObject,
  constraints: Schema.optionalKey(RuleMap),
  utils: Schema.optionalKey(RuleMap),
});

type AstGrepConfig = typeof AstGrepConfig.Type;

const configError = (message: string) => new EngineConfigError({ message });

const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

interface ReadConfig {
  readonly config: AstGrepConfig;
  readonly patterns: ReadonlyArray<string>;
}

const decodeJson = Schema.decodeUnknownResult(Schema.Json);

const readJson = (text: string): Result.Result<Schema.Json, EngineConfigError> =>
  Result.try({
    try: () => decodeJson(parseYaml(text)),
    catch: (cause) => configError(`not valid YAML: ${describeCause(cause)}`),
  }).pipe(
    Result.flatMap((decoded) =>
      Result.mapError(decoded, (e) =>
        configError(`rule.yaml is not plain JSON-compatible data: ${e.message}`),
      ),
    ),
  );

const readConfig = (text: string): Result.Result<ReadConfig, EngineConfigError> =>
  readJson(text).pipe(
    Result.flatMap((raw) =>
      Result.mapError(
        Schema.decodeUnknownResult(AstGrepConfig)(raw, { onExcessProperty: "error" }),
        (e) =>
          configError(
            `not a valid ast-grep rule (allowed keys: language, rule, constraints, utils): ${e.message}`,
          ),
      ).pipe(Result.map((config) => ({ config, patterns: patternsIn(raw) }))),
    ),
  );

const toNapi = (c: AstGrepConfig): NapiConfig => {
  const napi: NapiConfig = { rule: c.rule };

  if (c.constraints !== undefined) napi.constraints = c.constraints;

  if (c.utils !== undefined) napi.utils = c.utils;

  return napi;
};

type Language = NonNullable<AstGrepConfig["language"]>;

const langs: Readonly<Record<Language, Lang>> = { TypeScript: Lang.TypeScript, Tsx: Lang.Tsx };

function patternsIn(value: Schema.Json): ReadonlyArray<string> {
  if (Array.isArray(value)) return value.flatMap(patternsIn);

  if (!isJsonObject(value)) return [];

  return Object.entries(value).flatMap(([key, v]) => {
    if (key !== "pattern") return patternsIn(v);

    if (Predicate.isString(v)) return [v];

    return isJsonObject(v) && Predicate.isString(v["context"]) ? [v["context"]] : [];
  });
}

const errorNode: NapiConfig = { rule: { kind: "ERROR" } };

const parsesCleanly = (lang: Lang, pattern: string): boolean =>
  Option.isNone(Option.fromNullishOr(parse(lang, pattern).root().find(errorNode)));

const checkPattern = (c: AstGrepConfig, pattern: string): Result.Result<void, EngineConfigError> =>
  Result.try({
    try: () => {
      const candidates =
        c.language === undefined ? [Lang.TypeScript, Lang.Tsx] : [langs[c.language]];

      return candidates.some((lang) => parsesCleanly(lang, pattern));
    },
    catch: (cause) => configError(`cannot check pattern ${pattern}: ${describeCause(cause)}`),
  }).pipe(
    Result.flatMap((ok) =>
      ok
        ? Result.void
        : Result.fail(configError(`pattern ${JSON.stringify(pattern)} is not valid code`)),
    ),
  );

// WHY: `trial` runs the rule through ast-grep, which is the real validator; the schema only checks plain objects (ADR-0018).
const trial = (c: AstGrepConfig): Result.Result<void, EngineConfigError> =>
  Result.try({
    try: () => {
      parse(c.language === "Tsx" ? Lang.Tsx : Lang.TypeScript, "")
        .root()
        .findAll(toNapi(c));
    },
    catch: (cause) => configError(`ast-grep rejects the rule: ${describeCause(cause)}`),
  });

const checkPatterns = ({ config, patterns }: ReadConfig): Result.Result<void, EngineConfigError> =>
  patterns.reduce<Result.Result<void, EngineConfigError>>(
    (acc, p) => Result.flatMap(acc, () => checkPattern(config, p)),
    Result.void,
  );

const decodeConfig = (text: string): Effect.Effect<void, EngineConfigError> =>
  Effect.fromResult(
    readConfig(text).pipe(
      Result.flatMap((r) => Result.flatMap(trial(r.config), () => checkPatterns(r))),
    ),
  );

const langOfFile = (file: string): Option.Option<Language> => {
  if (/\.(?:ts|mts|cts)$/.test(file)) return Option.some("TypeScript");

  return file.endsWith(".tsx") ? Option.some("Tsx") : Option.none();
};

const engineError = (message: string) => new EngineError({ engine: "ast-grep", message });

interface Prepared {
  readonly rule: LoadedRule;
  readonly language: Option.Option<Language>;
  readonly config: NapiConfig;
}

const prepare = (rule: LoadedRule): Result.Result<Prepared, EngineError> =>
  Option.match(rule.configText, {
    onNone: () => Result.fail(engineError(`rule ${rule.pkg.id}: has no config`)),
    onSome: (text) =>
      readConfig(text).pipe(
        Result.mapError((e) => engineError(`rule ${rule.pkg.id}: ${e.message}`)),
        Result.map(({ config: c }) => ({
          rule,
          language: Option.fromNullishOr(c.language),
          config: toNapi(c),
        })),
      ),
  });

const appliesTo = (p: Prepared, language: Language): boolean =>
  Option.match(p.language, { onNone: () => true, onSome: (l) => l === language });

const scan = (
  prepared: ReadonlyArray<Prepared>,
  file: string,
  language: Language,
  text: string,
): Effect.Effect<ReadonlyArray<Violation>, EngineError> =>
  Effect.try({
    try: () => {
      const root = parse(langs[language], text).root();

      return prepared
        .filter((p) => appliesTo(p, language))
        .flatMap((p) =>
          root.findAll(p.config).map((node) => {
            const { start } = node.range();

            return {
              rule: p.rule.pkg.id,
              file,
              line: start.line + 1,
              col: start.column + 1,
              message: "",
            };
          }),
        );
    },
    catch: (cause) => engineError(`cannot scan ${file}: ${describeCause(cause)}`),
  });

/**
 * The ast-grep engine: one ast-grep rule per package, run through `@ast-grep/napi`. Files are
 * read through the FileSystem service; each file is parsed once and all rules run on that tree.
 */
export const astGrepEngine: Effect.Effect<Engine, never, FileSystem.FileSystem> = Effect.gen(
  function* () {
    const fs = yield* FileSystem.FileSystem;

    const engine: Engine = {
      id: "ast-grep",
      decodeConfig,
      run: (rules, files) =>
        Effect.gen(function* () {
          const prepared = yield* Effect.forEach(rules, (rule) => Effect.fromResult(prepare(rule)));
          const out: Violation[] = [];

          for (const file of files) {
            const language = langOfFile(file);

            if (Option.isNone(language)) continue;

            const text = yield* fs
              .readFileString(file)
              .pipe(Effect.mapError((e) => engineError(`cannot read ${file}: ${e.message}`)));

            out.push(...(yield* scan(prepared, file, language.value, text)));
          }

          return out;
        }),
    };

    return engine;
  },
);
