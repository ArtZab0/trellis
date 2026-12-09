import { Effect, Layer, Option } from "effect";
import {
  clockTripwireLayer,
  convertNondeterminism,
  httpTripwireLayer,
  type NondeterminismError,
  readOnlyFileSystemLayer,
  seededRandomLayer,
  simClockLayer,
} from "@trellis/dst";
import type { FileSystem } from "effect";
import type { StageFailure } from "@trellis/schema";
import { shapeFailure } from "./shape.js";
import type { DigestString, ReportEntry, Stage, StageId, StageResult } from "./stage.js";

/** What one stage run produced: the result for the report and, when it failed, the failure. */
export interface StageOutcome {
  readonly result: ReportEntry;
  readonly failure: Option.Option<StageFailure>;
}

const servicesFor = (seed: number) =>
  Layer.mergeAll(simClockLayer(0), clockTripwireLayer, httpTripwireLayer, seededRandomLayer(seed));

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

/**
 * Runs one stage under fresh gate services (simulated clock, clock and network tripwires, seeded
 * random, read-only file system). A tripwire becomes a failed stage; any other defect stays a defect.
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

  return convertNondeterminism(program).pipe(
    Effect.catchTag("NondeterminismError", (error) =>
      Effect.succeed(outcomeOf(stage.name, seed, nondeterminismResult(error), {})),
    ),
    Effect.provide(servicesFor(seed)),
    Effect.provide(readOnlyFileSystemLayer),
  );
};
