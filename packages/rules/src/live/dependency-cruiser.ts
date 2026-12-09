import { isAbsolute, relative, resolve } from "node:path";
import {
  cruise,
  type IForbiddenRuleType,
  type ICruiseOptions,
  type ICruiseResult,
} from "dependency-cruiser";
import { Effect, Result, Schema } from "effect";
import {
  type Engine,
  EngineConfigError,
  EngineError,
  type LoadedRule,
  type Violation,
} from "../types.js";

/** Files handed to `cruise`. Others are skipped silently, like the other adapters. */
const SUPPORTED = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/;

const PathCondition = Schema.Record(Schema.String, Schema.Unknown);

/**
 * One dependency-cruiser `forbidden` rule entry as JSON (ADR-0018). `from` and `to` are
 * required. `name` comes from the Trellis rule id, so it is not allowed here, and neither is
 * `scope`: only module-level rules are supported. Unknown top-level keys are rejected. The
 * inner shape of `from`/`to` is dependency-cruiser's; `validateWithCruiser` checks it.
 * `severity: "ignore"` makes the rule silent; any other severity reports a violation.
 */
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

const readConfig = (text: string): Result.Result<DepCruiseConfig, EngineConfigError> =>
  Result.try({
    try: (): unknown => JSON.parse(text),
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

const forbiddenRule = (name: string, c: DepCruiseConfig): IForbiddenRuleType => ({
  name,
  severity: c.severity ?? "error",
  ...(c.comment === undefined ? {} : { comment: c.comment }),
  from: c.from,
  to: c.to,
});

/** Options shared by validation and runs. No config file, no cache, no tsconfig is ever read. */
const baseOptions = (
  baseDir: string,
  forbidden: ReadonlyArray<IForbiddenRuleType>,
): ICruiseOptions => ({
  baseDir,
  cache: false,
  validate: true,
  ruleSet: { forbidden: [...forbidden] },
  // Follow nothing: the input files are the only modules read; their imports are resolved (so
  // `to` conditions work) but not entered.
  doNotFollow: { path: "." },
  tsPreCompilationDeps: true,
});

/** dependency-cruiser's own validation (schema, unsafe regexes) by cruising zero files. */
const validateWithCruiser = (c: DepCruiseConfig): Effect.Effect<void, EngineConfigError> =>
  Effect.tryPromise({
    try: () => cruise([], baseOptions(process.cwd(), [forbiddenRule("check", c)])),
    catch: (cause) => configError(`dependency-cruiser rejects the rule: ${describeCause(cause)}`),
  }).pipe(Effect.asVoid);

const decodeConfig = (text: string): Effect.Effect<void, EngineConfigError> =>
  Effect.fromResult(readConfig(text)).pipe(Effect.flatMap(validateWithCruiser));

const prepare = (rule: LoadedRule): Result.Result<IForbiddenRuleType, EngineError> => {
  if (rule.configText._tag === "None") {
    return Result.fail(engineError(`rule ${rule.pkg.id}: has no config`));
  }
  return readConfig(rule.configText.value).pipe(
    Result.mapError((e) => engineError(`rule ${rule.pkg.id}: ${e.message}`)),
    Result.map((c) => forbiddenRule(rule.pkg.id, c)),
  );
};

/**
 * Findings are per import, but dependency-cruiser exposes no line for an import, so every
 * violation is reported on the importing file at line 1, col 1. The target is in the message.
 */
const toViolations = (
  result: ICruiseResult,
  rules: ReadonlyMap<string, LoadedRule>,
  inputs: ReadonlyMap<string, string>,
  baseDir: string,
): ReadonlyArray<Violation> =>
  result.summary.violations.flatMap((v) => {
    const file = inputs.get(resolve(baseDir, v.from));
    const rule = rules.get(v.rule.name);
    if (file === undefined || rule === undefined || v.type !== "dependency") return [];
    return [
      {
        rule: rule.pkg.id,
        file,
        line: 1,
        col: 1,
        // Placeholder until RULES-06 loads the message text.
        message: `see ${rule.pkg.message} of rule ${rule.pkg.id}: ${v.from} imports ${v.to}`,
      },
    ];
  });

const byFileThenMessage = (a: Violation, b: Violation): number =>
  a.file === b.file ? a.message.localeCompare(b.message) : a.file.localeCompare(b.file);

const runCruise = (
  baseDir: string,
  rules: ReadonlyArray<LoadedRule>,
  files: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<Violation>, EngineError> =>
  Effect.gen(function* () {
    const forbidden = yield* Effect.forEach(rules, (r) => Effect.fromResult(prepare(r)));
    const inputs = new Map(files.map((f) => [resolve(baseDir, f), f] as const));
    const { output } = yield* Effect.tryPromise({
      try: () =>
        cruise(
          [...inputs.keys()].map((abs) => relative(baseDir, abs)),
          {
            ...baseOptions(baseDir, forbidden),
            enhancedResolveOptions: {
              extensions: [".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs", ".json"],
            },
          },
        ),
      catch: (cause) => engineError(`cruise failed: ${describeCause(cause)}`),
    });
    if (typeof output === "string") return yield* engineError("cruise returned text, not a result");
    const byId = new Map(rules.map((r) => [r.pkg.id, r] as const));
    return [...toViolations(output, byId, inputs, baseDir)].sort(byFileThenMessage);
  });

/**
 * dependency-cruiser engine rooted at `baseDir`. Paths that `from`/`to` regexes match are
 * relative to `baseDir`, posix style. Determinism: no `.dependency-cruiser.*` or tsconfig is
 * read (the API never loads config files; `tsConfig` is left unset, so path aliases do not
 * resolve), no cache is used, and the module graph is not followed past the input files.
 */
export const dependencyCruiserEngineAt = (baseDir: string): Engine => ({
  id: "dependency-cruiser",
  decodeConfig,
  run: (rules, files) => {
    const root = isAbsolute(baseDir) ? baseDir : resolve(baseDir);
    const supported = files.filter((f) => SUPPORTED.test(f));
    return rules.length === 0 || supported.length === 0
      ? Effect.succeed([])
      : runCruise(root, rules, supported);
  },
});

/** The dependency-cruiser engine rooted at the process working directory. */
export const dependencyCruiserEngine: Effect.Effect<Engine> = Effect.sync(() =>
  dependencyCruiserEngineAt(process.cwd()),
);
