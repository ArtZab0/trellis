import { TrellisCheckConfig } from "@trellis/schema";
import { Effect, FileSystem, Result, Schema } from "effect";
import {
  type Engine,
  EngineConfigError,
  EngineError,
  type LoadedRule,
  type Violation,
} from "../types.js";
import { analyze, type FileFacts } from "./trellis-analyze.js";

const ID = "trellis";

/** The files this engine measures; the same set as the other adapters. Others are skipped. */
const SUPPORTED = /\.(?:ts|tsx|mts|cts)$/;

type SizeCheck = "file-lines" | "function-lines" | "complexity" | "params";

/** A validated rule config: one of the four measuring checks and its limit. */
interface Check {
  readonly check: SizeCheck;
  readonly max: number;
}

const configError = (message: string) => new EngineConfigError({ message });

const isSizeCheck = (c: TrellisCheckConfig["check"]): c is SizeCheck =>
  c === "file-lines" || c === "function-lines" || c === "complexity" || c === "params";

/**
 * `{ "check": "file-lines" | "function-lines" | "complexity" | "params", "max": <n> }`.
 * `max` is required and a finding is a measure strictly above it. `allow` is not used by
 * these checks and is rejected. `comments` and `suppressions` arrive in M2-02 task 4.
 */
const parseConfig = (text: string): Effect.Effect<Check, EngineConfigError> =>
  Effect.gen(function* () {
    const json = yield* Effect.try({
      try: (): unknown => JSON.parse(text),
      catch: (e) => configError(`is not valid JSON: ${e instanceof Error ? e.message : "?"}`),
    });
    const decoded = Schema.decodeUnknownResult(TrellisCheckConfig, { onExcessProperty: "error" })(
      json,
    );
    if (decoded._tag === "Failure") {
      return yield* configError(
        `must be { "check": ..., "max": <n> } with no other keys: ${String(decoded.failure)}`,
      );
    }
    const { check, max, allow } = decoded.success;
    if (!isSizeCheck(check)) {
      return yield* configError(
        `check "${check}" is not available yet; it comes with the comments and suppressions checks in M2-02 task 4`,
      );
    }
    if (allow !== undefined) return yield* configError(`check "${check}" does not take "allow"`);
    if (max === undefined) return yield* configError(`check "${check}" requires "max"`);
    return { check, max };
  });

const decodeConfig = (text: string): Effect.Effect<void, EngineConfigError> =>
  parseConfig(text).pipe(Effect.asVoid);

const failure = (message: string) => new EngineError({ engine: ID, message });

const found = (rule: string, file: string, line: number, col: number): Violation => ({
  rule,
  file,
  line,
  col,
  message: `see message.md of rule ${rule}`,
});

/** Findings of one rule in one file. */
const findings = (
  id: string,
  c: Check,
  file: string,
  facts: FileFacts,
): ReadonlyArray<Violation> => {
  if (c.check === "file-lines") {
    return facts.fileLines > c.max ? [found(id, file, 1, 1)] : [];
  }
  return facts.measured
    .filter((m) => {
      if (c.check === "function-lines") return m.params !== undefined && m.lines > c.max;
      if (c.check === "params") return m.params !== undefined && m.params > c.max;
      return m.complexity > c.max;
    })
    .map((m) => found(id, file, m.line, m.col));
};

const configure = (
  rule: LoadedRule,
): Effect.Effect<{ readonly id: string; readonly check: Check }, EngineError> =>
  Effect.gen(function* () {
    if (rule.configText._tag === "None") {
      return yield* failure(`rule ${rule.pkg.id} has no config for the trellis engine`);
    }
    const parsed = yield* parseConfig(rule.configText.value).pipe(
      Effect.mapError((e) => failure(`rule ${rule.pkg.id}: config ${e.message}`)),
    );
    return { id: rule.pkg.id, check: parsed };
  });

/**
 * The `trellis` engine (ADR-0018), size/complexity/params checks. Each file is read through the
 * FileSystem service and parsed once with the TypeScript compiler API, however many rules run.
 *
 * - `file-lines`: physical lines (newline characters, plus one for a last line without a
 *   trailing newline). Reported at 1:1.
 * - `function-lines`: first to last line of each function, method, accessor, constructor or
 *   arrow function that has a body. Only implementations are checked: bodyless overload
 *   signatures and abstract methods are not. Every check reports a function where ESLint's
 *   `complexity` does: the `=>` token of an arrow, else the start of the node.
 * - A file with a syntax error is an EngineError naming the file and the first diagnostic.
 * - `complexity`: cyclomatic complexity as ESLint's classic `complexity` rule counts it.
 * - `params`: parameters per function-like node; a `this` parameter does not count.
 */
export const trellisEngine: Effect.Effect<Engine, never, FileSystem.FileSystem> = Effect.gen(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    return {
      id: ID,
      decodeConfig,
      run: (rules, files) =>
        Effect.gen(function* () {
          const configured = yield* Effect.forEach(rules, configure);
          const facts = yield* Effect.forEach(
            files.filter((f) => SUPPORTED.test(f)),
            (file) =>
              fs.readFileString(file).pipe(
                Effect.mapError((e) => failure(`cannot read ${file}: ${e.message}`)),
                Effect.flatMap((text) =>
                  Result.match(analyze(file, text), {
                    onFailure: (m) => Effect.fail(failure(`syntax error in ${file}: ${m}`)),
                    onSuccess: (facts) => Effect.succeed({ file, facts }),
                  }),
                ),
              ),
          );
          return configured.flatMap((r) =>
            facts.flatMap((f) => findings(r.id, r.check, f.file, f.facts)),
          );
        }),
    };
  },
);
