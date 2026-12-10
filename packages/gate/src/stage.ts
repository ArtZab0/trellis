import type { Effect, FileSystem } from "effect";
import type { HttpClient } from "effect/http";
import type { NondeterminismError, SimClock } from "@trellis/dst";
import type { ToolError, ToolRunner } from "./tool-runner.js";
import type { Digest as DigestSchema, Finding, GateReport, StageName } from "@trellis/schema";

/** A stage name, such as `"unit"`. */
export type StageId = typeof StageName.Type;

/** A content digest string. */
export type DigestString = typeof DigestSchema.Type;

/** One stage's entry in the report's `results`. */
export type ReportEntry = GateReport["results"][StageId];

/** The only services a stage may use: simulated time, a read-only file system, a refusing network and the tool runner. */
export type GateServices = SimClock | FileSystem.FileSystem | HttpClient.HttpClient | ToolRunner;

/** What the runner tells a stage about the run. */
export interface StageContext {
  readonly seed: number;
}

/** A stage's summary numbers or labels, recorded in the report. */
export type StageSummary = Readonly<Record<string, number | string>>;

/** A failed stage result: ADR-0017 failure parts. */
export interface StageFail {
  readonly verdict: "fail";
  readonly summary: StageSummary;
  readonly what: string;
  readonly findings: ReadonlyArray<Finding>;
  readonly repro: { readonly inputs: Readonly<Record<string, string>> };
}

/** A stage's verdict. */
export type StageResult = { readonly verdict: "pass"; readonly summary: StageSummary } | StageFail;

/** One gate stage. Its effects may fail only with `NondeterminismError` or `ToolError`; the runner turns both into a failed stage. */
export interface Stage {
  readonly name: StageId;
  readonly inputs: (
    context: StageContext,
  ) => Effect.Effect<ReadonlyArray<DigestString>, NondeterminismError | ToolError, GateServices>;
  readonly run: (
    context: StageContext,
  ) => Effect.Effect<StageResult, NondeterminismError | ToolError, GateServices>;
}
