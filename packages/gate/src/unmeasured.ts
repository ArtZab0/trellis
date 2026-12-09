import type { GateReport } from "@trellis/schema";

/** The digest standing in for an input nothing measures yet (for example the gate image). */
export const unmeasuredDigest = `sha256:${"0".repeat(64)}` as const;

type Unmeasured = Pick<GateReport, "bounds" | "traceability" | "checks" | "trends" | "uncertified">;

/** The values for report fields no stage measures yet (ADR-0020); M3-05 and M3-12 replace them. */
export const unmeasured: Unmeasured = {
  bounds: { propertySeeds: [], propertyRuns: 1, dstSeeds: [], dstSteps: 0, machineDepth: 0 },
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
};
