import { ESLint, Linter } from "eslint";
import { Effect, FileSystem, Option, Result, Schema } from "effect";
import tseslint from "typescript-eslint";
import { parseJsonText } from "../json-text.js";
import {
  type Engine,
  EngineConfigError,
  EngineError,
  type LoadedRule,
  type Violation,
} from "../types.js";

const ID = "eslint";

const SUPPORTED = /\.(?:ts|tsx|mts|cts)$/;

type Rules = Linter.RulesRecord;

const isSeverity = (x: unknown): x is Linter.Severity | Linter.StringSeverity =>
  x === "off" || x === "warn" || x === "error" || x === 0 || x === 1 || x === 2;

const EslintConfig = Schema.Struct({
  rules: Schema.Record(Schema.String, Schema.Array(Schema.Json)),
});

const baseConfig = (rules: Rules): Linter.Config => ({
  files: ["**/*.{ts,tsx,mts,cts}"],
  linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "off" },
  languageOptions: { parser: tseslint.parser },
  plugins: { "@typescript-eslint": tseslint.plugin },
  rules,
});

// WHY: ESLint itself rejects unknown rule ids and bad options, run on an empty file (ADR-0018).
const lintCheck = (rules: Rules): Effect.Effect<void, EngineConfigError> =>
  Effect.try({
    try: () => new Linter({ cwd: "/" }).verify("", [baseConfig(rules)], { filename: "/check.ts" }),
    catch: (e) => configError(e instanceof Error ? e.message : "ESLint rejected the config"),
  }).pipe(
    Effect.flatMap((messages) => {
      const bad = messages.find((m) => Option.isNone(Option.fromNullishOr(m.ruleId)));

      return bad === undefined ? Effect.void : Effect.fail(configError(bad.message));
    }),
  );

const configError = (message: string) => new EngineConfigError({ message });

const checkRules = (
  input: Readonly<Record<string, ReadonlyArray<unknown>>>,
): Effect.Effect<Rules, EngineConfigError> =>
  Effect.gen(function* () {
    const ids = Object.keys(input);

    if (ids.length === 0) return yield* configError("must configure at least one rule");
    const rules: Rules = {};

    for (const id of ids) {
      const [severity, ...options] = input[id] ?? [];

      if (severity === "off" || severity === 0) {
        return yield* configError(
          `rule ${id} is switched off; remove it, an off rule checks nothing`,
        );
      }

      if (!isSeverity(severity)) {
        return yield* configError(
          `rule ${id} must start with a severity: "off", "warn", "error", 0, 1 or 2`,
        );
      }

      rules[id] = [severity, ...options];
    }

    yield* lintCheck(rules);

    return rules;
  });

const parseConfig = (text: string): Effect.Effect<Rules, EngineConfigError> =>
  Effect.gen(function* () {
    const json = yield* parseJsonText(text);
    const decoded = Schema.decodeUnknownResult(EslintConfig, { onExcessProperty: "error" })(json);

    if (Result.isFailure(decoded)) {
      return yield* configError(
        `must be { "rules": { "<rule id>": [severity, ...options] } }: ${String(decoded.failure)}`,
      );
    }

    return yield* checkRules(decoded.success.rules);
  });

const decodeConfig = (text: string): Effect.Effect<void, EngineConfigError> =>
  parseConfig(text).pipe(Effect.asVoid);

const failure = (message: string) => new EngineError({ engine: ID, message });

const linterFor = (rules: Rules): ESLint =>
  new ESLint({ cwd: "/", overrideConfigFile: true, overrideConfig: [baseConfig(rules)] });

type Texts = ReadonlyArray<{ readonly file: string; readonly text: string }>;

interface Configured {
  readonly id: string;
  readonly rules: Rules;
}

const lintFile = (
  eslint: ESLint,
  owner: ReadonlyMap<string, string>,
  file: string,
  text: string,
): Effect.Effect<ReadonlyArray<Violation>, EngineError> =>
  Effect.tryPromise({
    try: () => eslint.lintText(text, { filePath: file }),
    catch: (e) => failure(`ESLint crashed on ${file}: ${e instanceof Error ? e.message : "?"}`),
  }).pipe(
    Effect.flatMap((results) =>
      Effect.forEach(
        results.flatMap((r) => r.messages),
        (m) => {
          const ruleId = Option.fromNullishOr(m.ruleId);
          const rule = Option.flatMap(ruleId, (id) => Option.fromUndefinedOr(owner.get(id)));

          // WHY: no ruleId with severity 1 and no `fatal` means ESLint ignored the file, not a finding (ADR-0018).
          if (Option.isNone(ruleId) && m.fatal !== true && m.severity === 1) {
            return Effect.succeed([]);
          }

          return Option.isNone(rule)
            ? Effect.fail(failure(`ESLint could not lint ${file}: ${m.message}`))
            : Effect.succeed([
                {
                  rule: rule.value,
                  file,
                  line: m.line,
                  col: m.column,
                  message: "",
                },
              ]);
        },
      ),
    ),
    Effect.map((found) => found.flat()),
  );

const batches = (
  configured: ReadonlyArray<Configured>,
): ReadonlyArray<ReadonlyArray<Configured>> => {
  const out: Configured[][] = [];

  for (const c of configured) {
    const fits = out.find((b) =>
      b.every((o) => Object.keys(c.rules).every((k) => !(k in o.rules))),
    );

    if (fits === undefined) out.push([c]);
    else fits.push(c);
  }

  return out;
};

const runBatch = (batch: ReadonlyArray<Configured>, texts: Texts) => {
  const owner = new Map(batch.flatMap((c) => Object.keys(c.rules).map((k) => [k, c.id] as const)));
  const eslint = linterFor(batch.reduce<Rules>((all, c) => ({ ...all, ...c.rules }), {}));

  return Effect.forEach(texts, ({ file, text }) => lintFile(eslint, owner, file, text));
};

const configure = (rule: LoadedRule): Effect.Effect<Configured, EngineError> =>
  Effect.gen(function* () {
    if (Option.isNone(rule.configText)) {
      return yield* failure(`rule ${rule.pkg.id} has no config for the eslint engine`);
    }

    const rules = yield* parseConfig(rule.configText.value).pipe(
      Effect.mapError((e) => failure(`rule ${rule.pkg.id}: config ${e.message}`)),
    );

    return { id: rule.pkg.id, rules };
  });

/**
 * The `eslint` engine (ADR-0018). Files are read through the FileSystem service; ESLint only
 * ever sees text. Each file is read once, and linted once per batch of rules (one batch unless
 * two rules configure the same ESLint rule id).
 */
export const eslintEngine: Effect.Effect<Engine, never, FileSystem.FileSystem> = Effect.gen(
  function* () {
    const fs = yield* FileSystem.FileSystem;

    return {
      id: ID,
      decodeConfig,
      run: (rules, files) =>
        Effect.gen(function* () {
          const texts = yield* Effect.forEach(
            files.filter((f) => SUPPORTED.test(f)),
            (file) =>
              fs.readFileString(file).pipe(
                Effect.map((text) => ({ file, text })),
                Effect.mapError((e) => failure(`cannot read ${file}: ${e.message}`)),
              ),
          );

          const configured = yield* Effect.forEach(rules, configure);
          const found = yield* Effect.forEach(batches(configured), (b) => runBatch(b, texts));

          return found.flat(2);
        }),
    };
  },
);
