import { Effect, Option, Result, Schema } from "effect";
import { isRecord } from "../is-record.js";
import { parseJsonText } from "../json-text.js";
import { EngineConfigError } from "../types.js";

/** A JS plugin the engine itself registers (never a rule config): its oxlint name and entry file. */
export interface OxlintPlugin {
  readonly name: string;
  /** Absolute path of the plugin's entry file (`.js` or `.ts`). */
  readonly entry: string;
}

const BUILT_IN_SCOPES: ReadonlySet<string> = new Set([
  "eslint",
  "typescript",
  "unicorn",
  "oxc",
  "import",
  "react",
  "react-perf",
  "jsx-a11y",
  "nextjs",
  "jest",
  "vitest",
  "jsdoc",
  "node",
  "promise",
  "vue",
  "regexp",
]);

/** Built-in scopes oxlint enables on its own; the others need `plugins: [...]` in the config. */
export const DEFAULT_SCOPES: ReadonlySet<string> = new Set([
  "eslint",
  "typescript",
  "unicorn",
  "oxc",
]);

/** The built-in scopes among `ids` that the config must enable with `plugins`, sorted. */
export const pluginScopes = (ids: ReadonlyArray<string>): ReadonlyArray<string> =>
  [
    ...new Set(
      ids.flatMap((id) => {
        const scope = scopeOf(id);

        return scope !== undefined && BUILT_IN_SCOPES.has(scope) && !DEFAULT_SCOPES.has(scope)
          ? [scope]
          : [];
      }),
    ),
  ].sort();

const OxlintConfig = Schema.Struct({
  rules: Schema.Record(Schema.String, Schema.Array(Schema.Json)),
});

export type OxlintRules = Readonly<Record<string, ReadonlyArray<unknown>>>;

const configError = (message: string) => new EngineConfigError({ message });

const isSeverity = (x: unknown): boolean => x === "warn" || x === "error" || x === 1 || x === 2;

/** The scope of a rule id: the text before the first `/`, or none for a core rule. */
export const scopeOf = (id: string): string | undefined => {
  const slash = id.indexOf("/");

  return slash < 0 ? undefined : id.slice(0, slash);
};

const checkRule = (
  id: string,
  entry: ReadonlyArray<unknown>,
  known: ReadonlySet<string>,
): Effect.Effect<void, EngineConfigError> =>
  Effect.gen(function* () {
    const scope = scopeOf(id);

    if (scope !== undefined && !known.has(scope) && !BUILT_IN_SCOPES.has(scope)) {
      return yield* configError(
        `rule ${id} comes from plugin "${scope}", which is not registered; configs cannot add plugins`,
      );
    }

    const severity = entry[0];

    if (severity === "off" || severity === 0) {
      return yield* configError(
        `rule ${id} is switched off; remove it, an off rule checks nothing`,
      );
    }

    if (!isSeverity(severity)) {
      return yield* configError(`rule ${id} must start with a severity: "warn", "error", 1 or 2`);
    }
  });

/**
 * Parses and validates an oxlint rule config. `jsPlugins` and `plugins` (and any other key) are
 * rejected, so a config can never load code. Plugin scopes must be registered with the engine or
 * built in.
 */
export const parseOxlintConfig = (
  text: string,
  plugins: ReadonlyArray<OxlintPlugin>,
): Effect.Effect<OxlintRules, EngineConfigError> =>
  Effect.gen(function* () {
    const json = yield* parseJsonText(text);

    if (isRecord(json) && ("jsPlugins" in json || "plugins" in json)) {
      return yield* configError("must not set jsPlugins or plugins; the engine registers plugins");
    }

    const decoded = Schema.decodeUnknownResult(OxlintConfig, { onExcessProperty: "error" })(json);

    if (decoded._tag === "Failure") {
      return yield* configError(
        `must be { "rules": { "<rule id>": [severity, ...options] } }: ${String(decoded.failure)}`,
      );
    }

    const rules = decoded.success.rules;
    const ids = Object.keys(rules);

    if (ids.length === 0) return yield* configError("must configure at least one rule");
    const known = new Set(plugins.map((p) => p.name));
    yield* Effect.forEach(ids, (id) => checkRule(id, rules[id] ?? [], known), { discard: true });

    return rules;
  });

const Diagnostic = Schema.Struct({
  message: Schema.String,
  code: Schema.optionalKey(Schema.String),
  filename: Schema.String,
  labels: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        span: Schema.Struct({ line: Schema.Number, column: Schema.Number }),
      }),
    ),
  ),
});

const Output = Schema.Struct({
  diagnostics: Schema.Array(Diagnostic),
  number_of_files: Schema.Number,
  number_of_rules: Schema.Number,
});

/** What a whole oxlint run reports. */
export interface Parsed {
  readonly findings: ReadonlyArray<Finding>;
  readonly files: number;
  readonly rules: number;
}

/** One finding of `oxlint --format json`, reduced to what the engine uses. */
export interface Finding {
  /** The rule id as written in a config (`name` for core rules, else `scope/name`). */
  readonly ruleKey: string;
  readonly filename: string;
  readonly line: number;
  /** The column as oxlint reports it: counted in UTF-8 bytes. */
  readonly col: number;
}

// WHY: `eslint(eqeqeq)` maps to the config key `eqeqeq` and `probe(no-foo)` to `probe/no-foo` (ADR-0019).
const keyOfCode = (code: string): string | undefined => {
  const match = Option.fromNullishOr(/^([^()]+)\((.+)\)$/.exec(code));

  if (Option.isNone(match)) return undefined;
  const [, scope, name] = match.value;

  if (scope === undefined || name === undefined) return undefined;

  return scope === "eslint" ? name : `${scope}/${name}`;
};

const parseJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

const findingOf = (d: typeof Diagnostic.Type): Result.Result<Finding, string> => {
  const key = d.code === undefined ? undefined : keyOfCode(d.code);

  if (key === undefined) return Result.fail(`${d.filename}: ${d.message}`);
  const span = d.labels?.[0]?.span;

  return Result.succeed({
    ruleKey: key,
    filename: d.filename,
    line: span?.line ?? 1,
    col: span?.column ?? 1,
  });
};

/**
 * Parses the JSON that oxlint prints. A diagnostic without a rule code (a syntax error, a parse
 * failure) is not a rule finding, so it returns a message for the caller to turn into an error.
 */
export const parseOxlintOutput = (
  stdout: string,
):
  | ({ readonly _tag: "ok" } & Parsed)
  | {
      readonly _tag: "bad";
      readonly message: string;
    } => {
  const json = parseJson(stdout);

  if (Result.isFailure(json)) {
    return { _tag: "bad", message: `output is not JSON: ${stdout.slice(0, 300)}` };
  }

  const decoded = Schema.decodeUnknownResult(Output)(json.success);

  if (decoded._tag === "Failure") {
    return { _tag: "bad", message: `unexpected output shape: ${String(decoded.failure)}` };
  }

  const findings = Result.all(decoded.success.diagnostics.map(findingOf));

  if (Result.isFailure(findings)) return { _tag: "bad", message: findings.failure };

  return {
    _tag: "ok",
    findings: findings.success,
    files: decoded.success.number_of_files,
    rules: decoded.success.number_of_rules,
  };
};
