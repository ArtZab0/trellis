import { Schema } from "effect";
import { GateReport, StageName } from "@trellis/schema";

const digest = (char: string) => `sha256:${char.repeat(64)}`;

const passAll = Object.fromEntries(
  StageName.literals.map((name) => [name, { verdict: "pass", summary: {} }]),
);

const raw = {
  version: 1,
  subject: { repo: "example/repo", commit: "a".repeat(40) },
  inputs: {
    image: digest("1"),
    lockfile: digest("2"),
    configDigest: digest("3"),
    specDigest: digest("4"),
    constitutionDigest: digest("5"),
  },
  bounds: { propertySeeds: [], propertyRuns: 1, dstSeeds: [], dstSteps: 0, machineDepth: 0 },
  results: passAll,
  traceability: { clauses: 0, clausesChecked: 0, codeUnits: 0, codeUnitsTraced: 0 },
  checks: {
    byOrigin: {
      "spec-generated": { count: 0, passed: 0 },
      "external-suite": { count: 0, passed: 0 },
      reference: { count: 0, passed: 0 },
      human: { count: 0, passed: 0 },
      implementer: { count: 0, passed: 0 },
    },
    independentShare: 0,
  },
  trends: {
    erosion: 0,
    verbosity: 0,
    linesPerClause: 0,
    buildSeconds: 0,
    baselineCommit: "0".repeat(40),
  },
  uncertified: { zones: [], lines: 0 },
  issuedAt: "2026-12-09T00:00:00.000Z",
  reproHash: digest("9"),
  failures: [],
};

export const baseReport: GateReport = Schema.decodeUnknownSync(GateReport)(raw);

/** The base report with other stage results; `failed` names stages that get a failure entry. */
export const withResults = (results: object, failed: ReadonlyArray<string>): GateReport =>
  Schema.decodeUnknownSync(GateReport)({
    ...raw,
    results: { ...passAll, ...results },
    failures: failed.map((stage) => ({
      stage,
      what: "failed",
      findings: [],
      truncated: 0,
      repro: { inputs: {} },
      rerun: "trellis gate",
    })),
  });
