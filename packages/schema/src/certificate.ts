import { Schema } from "effect";
import { Count, Glob, NonNegative, PositiveCount, Ratio, Text } from "./common.js";
import { CheckOrigin, Digest, Sha, StageName } from "./digest.js";

/** Why a stage did not run (ADR-0020). */
export const SkipReason = Schema.Literals(["not-in-pipeline", "not-selected"]);

/** Decoded skip reason. */
export type SkipReason = typeof SkipReason.Type;

const Summary = Schema.Record(Text, Schema.Union([Schema.Finite, Schema.String]));

const ran = <V extends Schema.Top>(verdict: V) => Schema.Struct({ verdict, summary: Summary });

const skippedWith = <R extends Schema.Top>(reason: R) =>
  Schema.Struct({ verdict: Schema.Literal("skipped"), skipped: reason, summary: Summary });

const atLeastOnePass = Schema.makeFilter<Readonly<Record<string, { readonly verdict: string }>>>(
  (results) =>
    Object.values(results).some((result) => result.verdict === "pass") ||
    "a run where every stage is skipped is not a pass (ADR-0020)",
);

const fields = <R extends Schema.Top>(result: R) => ({
  version: Schema.Literal(1),
  subject: Schema.Struct({ repo: Text, commit: Sha, artifact: Schema.optionalKey(Digest) }),
  inputs: Schema.Struct({
    image: Digest,
    lockfile: Digest,
    configDigest: Digest,
    specDigest: Digest,
    constitutionDigest: Digest,
  }),
  bounds: Schema.Struct({
    propertySeeds: Schema.Array(Schema.Int),
    propertyRuns: PositiveCount,
    dstSeeds: Schema.Array(Schema.Int),
    dstSteps: Count,
    machineDepth: Count,
  }),
  results: Schema.Record(StageName, result),
  traceability: Schema.Struct({
    clauses: Count,
    clausesChecked: Count,
    codeUnits: Count,
    codeUnitsTraced: Count,
  }),
  checks: Schema.Struct({
    byOrigin: Schema.Record(CheckOrigin, Schema.Struct({ count: Count, passed: Count })),
    independentShare: Ratio,
  }),
  differential: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ reference: Text, inputs: Count, differences: Count, allowlisted: Count }),
    ),
  ),
  trends: Schema.Struct({
    erosion: Schema.Finite,
    verbosity: Schema.Finite,
    linesPerClause: NonNegative,
    buildSeconds: NonNegative,
    baselineCommit: Sha,
  }),
  uncertified: Schema.Struct({ zones: Schema.Array(Glob), lines: Count }),
  issuedAt: Text,
  reproHash: Digest,
});

const certificateResult = Schema.Union([
  ran(Schema.Literal("pass")),
  skippedWith(Schema.Literal("not-in-pipeline")),
]);

/** `certificate.json`: issued only when every stage passes or is `not-in-pipeline`; signed next to the file (CONTRACTS §9). */
export const Certificate = Schema.Struct({
  ...fields(certificateResult),
  results: Schema.Record(StageName, certificateResult).check(atLeastOnePass),
});

/** Decoded certificate. */
export type Certificate = typeof Certificate.Type;

/** One problem a failed stage found; locations and tool messages only, never code excerpts (ADR-0017). */
export const Finding = Schema.Struct({
  message: Text,
  file: Schema.optionalKey(Text),
  line: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  rule: Schema.optionalKey(Text),
  fix: Schema.optionalKey(Text),
});

/** Decoded finding. */
export type Finding = typeof Finding.Type;

/** Why one stage failed and how to rerun it locally (ADR-0017). */
export const StageFailure = Schema.Struct({
  stage: StageName,
  what: Text.check(Schema.isMaxLength(200)),
  findings: Schema.Array(Finding).check(Schema.isMaxLength(50)),
  truncated: Count,
  repro: Schema.Struct({
    seed: Schema.optionalKey(Schema.Int),
    inputs: Schema.Record(Text, Text),
    artifact: Schema.optionalKey(Digest),
  }),
  rerun: Text,
});

/** Decoded stage failure. */
export type StageFailure = typeof StageFailure.Type;

const reportResult = Schema.Union([
  ran(Schema.Literals(["pass", "fail"])),
  skippedWith(SkipReason),
]);

/** `GateReport` without the failures-match-results check; for generating test values only. */
export const GateReportShape = Schema.Struct({
  ...fields(reportResult),
  failures: Schema.Array(StageFailure),
});

const failuresMatchResults = Schema.makeFilter<{
  readonly results: Readonly<Record<string, { readonly verdict: string }>>;
  readonly failures: ReadonlyArray<{ readonly stage: string }>;
}>((report) => {
  const expected = StageName.literals.filter((name) => report.results[name]?.verdict === "fail");
  const actual = report.failures.map((failure) => failure.stage);

  return (
    (expected.length === actual.length &&
      expected.every((name, index) => name === actual[index])) ||
    "failures must list exactly the failed stages, once each, in stage order (ADR-0017)"
  );
});

/** The shape of any build's gate output, where a stage may fail; never signed (CONTRACTS §9). */
export const GateReport = GateReportShape.check(failuresMatchResults);

/** Decoded gate report. */
export type GateReport = typeof GateReport.Type;
