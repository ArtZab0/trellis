import { Effect, Layer, Option } from "effect";
import {
  clockTripwireLayer,
  convertNondeterminism,
  httpTripwireLayer,
  makeTripLog,
  type NondeterminismDefect,
  NondeterminismError,
  readOnlyFileSystemLayer,
  seededRandomLayer,
  simClockLayer,
} from "@trellis/dst";
import type { FileSystem } from "effect";
import type { TripLogShape } from "@trellis/dst";
import type { StageFailure } from "@trellis/schema";
import { shapeFailure } from "./shape.js";
import type { DigestString, ReportEntry, Stage, StageId, StageResult } from "./stage.js";

/** What one stage run produced: the result for the report and, when it failed, the failure. */
export interface StageOutcome {
  readonly result: ReportEntry;
  readonly failure: Option.Option<StageFailure>;
}

const servicesFor = (seed: number, log: TripLogShape) =>
  Layer.mergeAll(
    simClockLayer(0),
    clockTripwireLayer(log),
    httpTripwireLayer(log),
    seededRandomLayer(seed),
  );

const nondeterminismResult = (error: NondeterminismError): StageResult => ({
  verdict: "fail",
  summary: {},
  what: `stage read a nondeterministic source (${error.source}): ${error.detail}`,
  findings: [{ message: error.detail, rule: `nondeterminism-${error.source}` }],
  repro: { inputs: {} },
});

const inputRecord = (digests: ReadonlyArray<DigestString>): Readonly<Record<string, string>> =>
  Object.fromEntries(digests.map((digest, index) => [`input.${String(index)}`, digest]));

const outcomeOf = (
  name: StageId,
  seed: number,
  result: StageResult,
  inputs: Readonly<Record<string, string>>,
): StageOutcome => ({
  result: { verdict: result.verdict, summary: result.summary },
  failure:
    result.verdict === "fail"
      ? Option.some(shapeFailure(name, seed, result, inputs))
      : Option.none(),
});

const asError = (defect: NondeterminismDefect): NondeterminismError =>
  new NondeterminismError({ source: defect.source, detail: defect.detail });

/**
 * Runs one stage under fresh gate services (simulated clock, clock and network tripwires, seeded
 * random, read-only file system). A tripwire becomes a failed stage, even when the stage caught the
 * defect and returned a pass (the trip is recorded in a per-stage log); any other defect stays a defect.
 */
export const runStage = (
  stage: Stage,
  seed: number,
): Effect.Effect<StageOutcome, never, FileSystem.FileSystem> => {
  const context = { seed };

  const program = Effect.gen(function* () {
    const digests = yield* stage.inputs(context);
    const result = yield* stage.run(context);

    return outcomeOf(stage.name, seed, result, inputRecord(digests));
  });

  const failed = (error: NondeterminismError): StageOutcome =>
    outcomeOf(stage.name, seed, nondeterminismResult(error), {});

  return Effect.gen(function* () {
    const log = yield* makeTripLog;

    const outcome = yield* convertNondeterminism(program).pipe(
      Effect.map((value): StageOutcome | NondeterminismError => value),
      Effect.catchTag("NondeterminismError", (error) => Effect.succeed(error)),
      Effect.provide(servicesFor(seed, log)),
    );

    const [tripped] = yield* log.trips;

    if (outcome instanceof NondeterminismError) return failed(outcome);

    return tripped === undefined ? outcome : failed(asError(tripped));
  }).pipe(Effect.provide(readOnlyFileSystemLayer));
};
