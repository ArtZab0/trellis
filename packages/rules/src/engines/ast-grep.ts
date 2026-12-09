import { Lang, type NapiConfig, parse } from "@ast-grep/napi";
import { Effect, FileSystem, Option, Result, Schema } from "effect";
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

// WHY: the rule's inner shape is ast-grep's own language. `trial` runs the rule through ast-grep
// at load time, and that probe is the real validator; these guards only check "is a plain object".
const RuleObject = Schema.declare((u: unknown): u is AstRule => isObject(u));
const RuleMap = Schema.declare(
  (u: unknown): u is AstRules => isObject(u) && Object.values(u).every(isObject),
);

/**
 * One ast-grep rule (ADR-0018): `id`, `message` and `severity` come from `rule.yaml`.
 * Unknown top-level keys (`fix`, `transform`, `id`, `severity`, ...) are rejected.
 * `language` is optional. When set (`TypeScript`: .ts/.mts/.cts, `Tsx`: .tsx) the rule runs only
 * on files of that language, parsed with that parser. When absent the rule runs on both, with
 * the parser chosen by file extension. Files of any other extension are not scanned.
 */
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

const readConfig = (text: string): Result.Result<AstGrepConfig, EngineConfigError> =>
  Result.try({
    try: (): unknown => parseYaml(text),
    catch: (cause) => configError(`not valid YAML: ${describeCause(cause)}`),
  }).pipe(
    Result.flatMap((raw) =>
      Result.mapError(
        Schema.decodeUnknownResult(AstGrepConfig)(raw, { onExcessProperty: "error" }),
        (e) =>
          configError(
            `not a valid ast-grep rule (allowed keys: language, rule, constraints, utils): ${e.message}`,
          ),
      ),
    ),
  );

const toNapi = (c: AstGrepConfig): NapiConfig => ({
  rule: c.rule,
  ...(c.constraints === undefined ? {} : { constraints: c.constraints }),
  ...(c.utils === undefined ? {} : { utils: c.utils }),
});

type Language = NonNullable<AstGrepConfig["language"]>;
const langs: Readonly<Record<Language, Lang>> = { TypeScript: Lang.TypeScript, Tsx: Lang.Tsx };

/** Every `pattern` string under `value`, at any depth (any/all/not/inside/has, utils, ...). */
const patternsIn = (value: unknown): ReadonlyArray<string> => {
  if (Array.isArray(value)) return value.flatMap(patternsIn);
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([key, v]) => {
    if (key !== "pattern") return patternsIn(v);
    if (typeof v === "string") return [v];
    return isObject(v) && typeof v["context"] === "string" ? [v["context"]] : [];
  });
};

const errorNode: NapiConfig = { rule: { kind: "ERROR" } };
const parsesCleanly = (lang: Lang, pattern: string): boolean =>
  parse(lang, pattern).root().find(errorNode) === null;

/** A pattern is fine when it parses without an ERROR node in some language the rule runs on. */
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

const checkPatterns = (c: AstGrepConfig): Result.Result<void, EngineConfigError> =>
  patternsIn([c.rule, c.utils, c.constraints]).reduce<Result.Result<void, EngineConfigError>>(
    (acc, p) => Result.flatMap(acc, () => checkPattern(c, p)),
    Result.void,
  );

const decodeConfig = (text: string): Effect.Effect<void, EngineConfigError> =>
  Effect.fromResult(
    readConfig(text).pipe(Result.flatMap((c) => Result.flatMap(trial(c), () => checkPatterns(c)))),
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
        Result.map((c) => ({
          rule,
          language: Option.fromNullishOr(c.language),
          config: toNapi(c),
        })),
      ),
  });

const appliesTo = (p: Prepared, language: Language): boolean =>
  Option.match(p.language, { onNone: () => true, onSome: (l) => l === language });

/** Parses `text` once and runs every applicable rule on that one tree. */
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
              // Placeholder until RULES-06 loads the message text.
              message: `see ${p.rule.pkg.message} of rule ${p.rule.pkg.id}`,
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
