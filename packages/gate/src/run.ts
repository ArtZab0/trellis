import { Effect, Option, Schema } from "effect";
import { GateReport, reproHash, StageName } from "@trellis/schema";
import type { FileSystem } from "effect";
import type { SkipReason } from "@trellis/schema";
import { runStage, type StageOutcome } from "./run-stage.js";
import type { Stage, StageId } from "./stage.js";
import type { ToolRunner } from "./tool-runner.js";
import { checksOf } from "./provenance/aggregate.js";
import { unmeasured } from "./unmeasured.js";

/** Everything one gate run needs; the CLI fills `subject`, `inputs` and `issuedAt` in `live/`. */
export interface GateRun {
  readonly stages: ReadonlyArray<Stage>;
  readonly only: Option.Option<StageId>;
  readonly seed: number;
  readonly subject: GateReport["subject"];
  readonly inputs: GateReport["inputs"];
  readonly issuedAt: string;
}

type Planned =
  | { readonly kind: "skip"; readonly reason: SkipReason }
  | { readonly kind: "run"; readonly stage: Stage };

const plan = (run: GateRun, name: StageId): Planned => {
  const stage = run.stages.find((candidate) => candidate.name === name);

  if (stage === undefined) return { kind: "skip", reason: "not-in-pipeline" };

  return Option.isSome(run.only) && run.only.value !== name
    ? { kind: "skip", reason: "not-selected" }
    : { kind: "run", stage };
};

const execute = (
  run: GateRun,
  name: StageId,
): Effect.Effect<StageOutcome, never, FileSystem.FileSystem | ToolRunner> => {
  const planned = plan(run, name);

  return planned.kind === "skip"
    ? Effect.succeed({
        result: { verdict: "skipped", skipped: planned.reason, summary: {} },
        failure: Option.none(),
      })
    : runStage(planned.stage, run.seed);
};

/** True when at least one stage ran (passed or failed); the CLI exits 2 otherwise. */
export const stagesRan = (report: GateReport): boolean =>
  Object.values(report.results).some((entry) => entry.verdict !== "skipped");

/** Seeds are 32-bit unsigned integers: the seeded `Random` reduces them mod 2^32, so larger ones would alias. */
export const Seed = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4294967295 }));

const placeholderHash = `sha256:${"0".repeat(64)}`;

const assemble = (run: GateRun, outcomes: ReadonlyArray<StageOutcome>) =>
  Schema.decodeUnknownEffect(GateReport)({
    version: 1,
    subject: run.subject,
    inputs: run.inputs,
    ...unmeasured,
    checks: checksOf(outcomes[StageName.literals.indexOf("unit")]?.result.summary ?? {}),
    results: Object.fromEntries(
      StageName.literals.map((name, index) => [name, outcomes[index]?.result]),
    ),
    failures: outcomes.flatMap((outcome) => Option.toArray(outcome.failure)),
    issuedAt: run.issuedAt,
    reproHash: placeholderHash,
  }).pipe(Effect.map((report) => ({ ...report, reproHash: reproHash(report) })));

/**
 * Runs every selected stage (all of them, even after a failure) and merges results in declared
 * order, so scheduling never shows in the report. The report is decoded against `GateReport`, so a
 * stage that returns out-of-contract output fails the run with a `SchemaError` (exit 2). Returns a
 * `GateReport` only: a certificate is issued separately (M3-05), never from here.
 */
export const runGate = (
  run: GateRun,
): Effect.Effect<GateReport, Schema.SchemaError, FileSystem.FileSystem | ToolRunner> =>
  Schema.decodeUnknownEffect(Seed)(run.seed).pipe(
    Effect.flatMap(() =>
      Effect.forEach(StageName.literals, (name) => execute(run, name), {
        concurrency: "unbounded",
      }),
    ),
    Effect.flatMap((outcomes) => assemble(run, outcomes)),
  );
