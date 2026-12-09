import { relative, resolve } from "node:path";
import {
  cruise,
  type IForbiddenRuleType,
  type ICruiseOptions,
  type ICruiseResult,
} from "dependency-cruiser";
import { Effect, FileSystem, Option, Predicate, Result, Schema } from "effect";
import {
  type Engine,
  EngineConfigError,
  EngineError,
  type LoadedRule,
  type Violation,
} from "../types.js";

const SUPPORTED = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/;

const PathCondition = Schema.Record(Schema.String, Schema.Unknown);

// WHY: only `comment`, `severity`, `from` and `to` are accepted, so a config cannot set options of its own (ADR-0018).
const DepCruiseConfig = Schema.Struct({
  comment: Schema.optionalKey(Schema.String),
  severity: Schema.optionalKey(Schema.Literals(["error", "warn", "info", "ignore"])),
  from: PathCondition,
  to: PathCondition,
});

type DepCruiseConfig = typeof DepCruiseConfig.Type;

const configError = (message: string) => new EngineConfigError({ message });
const engineError = (message: string) => new EngineError({ engine: "dependency-cruiser", message });

const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const parseJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const readConfig = (text: string): Result.Result<DepCruiseConfig, EngineConfigError> =>
  Result.try({
    try: () => parseJson(text),
    catch: (cause) => configError(`not valid JSON: ${describeCause(cause)}`),
  }).pipe(
    Result.flatMap((raw) =>
      Result.mapError(
        Schema.decodeUnknownResult(DepCruiseConfig)(raw, {
          onExcessProperty: "error",
        }),
        (e) =>
          configError(
            `not a valid dependency-cruiser rule (allowed keys: comment, severity, from, to; from and to are required): ${e.message}`,
          ),
      ),
    ),
  );

const forbiddenRule = (name: string, c: DepCruiseConfig): IForbiddenRuleType => {
  const base: IForbiddenRuleType = {
    name,
    severity: c.severity ?? "error",
    from: c.from,
    to: c.to,
  };

  return c.comment === undefined ? base : { ...base, comment: c.comment };
};

const baseOptions = (
  baseDir: string,
  forbidden: ReadonlyArray<IForbiddenRuleType>,
): ICruiseOptions => ({
  baseDir,
  cache: false,
  validate: true,
  ruleSet: { forbidden: [...forbidden] },
  doNotFollow: { path: "." },
  tsPreCompilationDeps: true,
});

const validateWithCruiser = (c: DepCruiseConfig): Effect.Effect<void, EngineConfigError> =>
  Effect.tryPromise({
    try: () => cruise([], baseOptions("/", [forbiddenRule("check", c)])),
    catch: (cause) => configError(`dependency-cruiser rejects the rule: ${describeCause(cause)}`),
  }).pipe(Effect.asVoid);

const decodeConfig = (text: string): Effect.Effect<void, EngineConfigError> =>
  Effect.fromResult(readConfig(text)).pipe(Effect.flatMap(validateWithCruiser));

const prepare = (rule: LoadedRule): Result.Result<IForbiddenRuleType, EngineError> => {
  if (Option.isNone(rule.configText)) {
    return Result.fail(engineError(`rule ${rule.pkg.id}: has no config`));
  }

  return readConfig(rule.configText.value).pipe(
    Result.mapError((e) => engineError(`rule ${rule.pkg.id}: ${e.message}`)),
    Result.map((c) => forbiddenRule(rule.pkg.id, c)),
  );
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

interface Position {
  readonly line: number;
  readonly col: number;
}

// WHY: the position is a text match of the first import of the specifier, not a parse, so it can differ from the real import site (ADR-0018).
const findImport = (text: string, specifier: string): Option.Option<Position> => {
  const pattern = new RegExp(
    `(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*|\\brequire\\s*\\(\\s*)(["'\`])${escapeRegExp(specifier)}\\1`,
  );

  const match = pattern.exec(text);

  if (match === null) return Option.none();
  const quote = match.index + match[0].indexOf(match[1] ?? '"');
  const before = text.slice(0, quote).split("\n");

  return Option.some({ line: before.length, col: (before[before.length - 1] ?? "").length + 1 });
};

interface ViolationContext {
  readonly rules: ReadonlyMap<string, LoadedRule>;
  readonly inputs: ReadonlyMap<string, string>;
  readonly texts: ReadonlyMap<string, string>;
  readonly baseDir: string;
}

const toViolations = (
  result: ICruiseResult,
  { rules, inputs, texts, baseDir }: ViolationContext,
): ReadonlyArray<Violation> =>
  result.summary.violations.flatMap((v) => {
    const abs = resolve(baseDir, v.from);
    const file = inputs.get(abs);
    const rule = rules.get(v.rule.name);

    if (file === undefined || rule === undefined || v.type !== "dependency") return [];

    const at = Option.getOrElse(findImport(texts.get(abs) ?? "", v.unresolvedTo ?? v.to), () => ({
      line: 1,
      col: 1,
    }));

    return [
      {
        rule: rule.pkg.id,
        file,
        line: at.line,
        col: at.col,
        message: `${v.from} imports ${v.to}`,
      },
    ];
  });

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const byPosition = (a: Violation, b: Violation): number =>
  cmp(a.file, b.file) || a.line - b.line || a.col - b.col || cmp(a.message, b.message);

const resolveOptions = {
  extensions: [".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".mjs", ".cjs", ".json"],
  exportsFields: ["exports"],
  conditionNames: ["import", "require", "node", "default", "types"],
  mainFields: ["types", "module", "main"],
};

const runCruise = (
  fs: FileSystem.FileSystem,
  baseDir: string,
  rules: ReadonlyArray<LoadedRule>,
  files: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<Violation>, EngineError> =>
  Effect.gen(function* () {
    const forbidden = yield* Effect.forEach(rules, (r) => Effect.fromResult(prepare(r)));
    const tsConfigPath = resolve(baseDir, "tsconfig.json");
    const hasTsConfig = yield* fs.exists(tsConfigPath).pipe(Effect.orElseSucceed(() => false));
    const inputs = new Map(files.map((f) => [resolve(baseDir, f), f] as const));

    const base: ICruiseOptions = {
      ...baseOptions(baseDir, forbidden),
      enhancedResolveOptions: resolveOptions,
    };

    const options: ICruiseOptions = hasTsConfig
      ? { ...base, tsConfig: { fileName: tsConfigPath } }
      : base;

    const { output } = yield* Effect.tryPromise({
      try: () =>
        cruise(
          [...inputs.keys()].map((abs) => relative(baseDir, abs)),
          options,
        ),
      catch: (cause) => engineError(`cruise failed: ${describeCause(cause)}`),
    });

    if (Predicate.isString(output)) return yield* engineError("cruise returned text, not a result");
    const byId = new Map(rules.map((r) => [r.pkg.id, r] as const));
    const importers = [...new Set(output.summary.violations.map((v) => resolve(baseDir, v.from)))];
    const texts = new Map<string, string>();

    for (const abs of importers) {
      const text = yield* fs
        .readFileString(abs)
        .pipe(Effect.mapError((e) => engineError(`cannot read ${abs}: ${e.message}`)));

      texts.set(abs, text);
    }

    return [...toViolations(output, { rules: byId, inputs, texts, baseDir })].sort(byPosition);
  });

/**
 * The dependency-cruiser engine. `ctx.root` is the baseDir: the paths that `from`/`to` regexes
 * match are relative to it, posix style (so `^src/` means `<root>/src/`). Determinism: no
 * `.dependency-cruiser.*` is read (the API never loads config files), no cache is used, and the
 * module graph is not followed past the input files. A `<root>/tsconfig.json`, when present, is
 * passed as `tsConfig` so its `paths` aliases resolve. Importing files are read through the FileSystem service.
 */
export const dependencyCruiserEngine: Effect.Effect<Engine, never, FileSystem.FileSystem> =
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    const engine: Engine = {
      id: "dependency-cruiser",
      decodeConfig,
      run: (rules, files, ctx) => {
        const supported = files.filter((f) => SUPPORTED.test(f));

        return rules.length === 0 || supported.length === 0
          ? Effect.succeed([])
          : runCruise(fs, resolve(ctx.root), rules, supported);
      },
    };

    return engine;
  });
