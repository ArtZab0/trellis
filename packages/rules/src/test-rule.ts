import { Data, Effect, Path } from "effect";
import { renderMessage } from "./message.js";
import { type Engine, EngineError, Engines, type LoadedRule, type Violation } from "./types.js";

/** The rule names an engine that is not registered. */
export class EngineNotRegistered extends Data.TaggedError("EngineNotRegistered")<{
  readonly rule: string;
  readonly engine: string;
  readonly message: string;
  readonly fix: string;
}> {}

/** A fixture file that did not behave: a bad one stayed silent, or a good one fired. */
export interface FixtureFailure {
  /** Fixture path relative to the rule directory. */
  readonly file: string;
  readonly expected: "violation" | "no-violation";
  /** What the engine reported for this file (empty for a silent bad fixture). */
  readonly violations: ReadonlyArray<Violation>;
}

/** The outcome of running a rule against its own fixtures. */
export interface RuleTestResult {
  readonly rule: string;
  readonly passed: boolean;
  readonly failures: ReadonlyArray<FixtureFailure>;
}

const runFixtures = (
  engine: Engine,
  loaded: LoadedRule,
  abs: (rel: string) => string,
): Effect.Effect<ReadonlyArray<Violation>, EngineError> =>
  Effect.gen(function* () {
    const { dir, pkg, fixtures } = loaded;

    if (engine.fixtureRoot !== "fixtures") {
      return yield* engine.run([loaded], [...fixtures.bad, ...fixtures.good].map(abs), {
        root: dir,
      });
    }

    const bad = yield* engine.run([loaded], fixtures.bad.map(abs), { root: abs(pkg.fixtures.bad) });

    const good = yield* engine.run([loaded], fixtures.good.map(abs), {
      root: abs(pkg.fixtures.good),
    });

    return [...bad, ...good];
  });

/**
 * Runs the rule's engine over its bad and good fixtures. Every bad file must produce at least
 * one violation of this rule, every good file none. Each offending file is listed.
 */
export const testRule = (
  loaded: LoadedRule,
): Effect.Effect<RuleTestResult, EngineNotRegistered | EngineError, Engines | Path.Path> =>
  Effect.gen(function* () {
    const { dir, pkg, fixtures } = loaded;
    const engines = yield* Engines;
    const engine = engines.get(pkg.engine);

    if (engine === undefined) {
      return yield* new EngineNotRegistered({
        rule: pkg.id,
        engine: pkg.engine,
        message: `rule ${pkg.id}: no engine named ${pkg.engine} is registered`,
        fix: `Register an engine with id ${pkg.engine}, or change engine in ${dir}/rule.yaml.`,
      });
    }

    const path = yield* Path.Path;
    const abs = (rel: string) => path.normalize(path.resolve(dir, rel));
    const inputs = new Set([...fixtures.bad, ...fixtures.good].map(abs));

    const seen = yield* runFixtures(engine, loaded, abs);

    const mine = seen
      .filter((v) => v.rule === pkg.id)
      .map((v) => ({ ...v, message: renderMessage(loaded.message, v.message) }));

    for (const v of mine) {
      if (!inputs.has(path.normalize(path.resolve(v.file)))) {
        return yield* new EngineError({
          engine: pkg.engine,
          message: `engine ${pkg.engine} reported ${v.file} for rule ${pkg.id}, which was not an input file`,
        });
      }
    }

    const forFile = (rel: string) =>
      mine.filter((v) => path.normalize(path.resolve(v.file)) === abs(rel));

    const failures: FixtureFailure[] = [
      ...fixtures.bad.flatMap((file): FixtureFailure[] =>
        forFile(file).length === 0 ? [{ file, expected: "violation", violations: [] }] : [],
      ),
      ...fixtures.good.flatMap((file): FixtureFailure[] => {
        const violations = forFile(file);

        return violations.length > 0 ? [{ file, expected: "no-violation", violations }] : [];
      }),
    ];

    return { rule: pkg.id, passed: failures.length === 0, failures };
  });
