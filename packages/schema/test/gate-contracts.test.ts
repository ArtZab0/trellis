import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { Certificate, CheckOrigin, GateReport, StageName } from "../src/index.js";

const digest = `sha256:${"a".repeat(64)}`;
const sha = "b".repeat(40);
/** How the loader parses contracts: unknown keys are errors. */
const STRICT = { onExcessProperty: "error" } as const;
const stages = StageName.literals;

type Entry = Record<string, unknown>;

const build = (results: Record<string, Entry>, extra: Record<string, unknown> = {}) => ({
  version: 1,
  subject: { repo: "r", commit: sha },
  inputs: {
    image: digest,
    lockfile: digest,
    configDigest: digest,
    specDigest: digest,
    constitutionDigest: digest,
  },
  bounds: { propertySeeds: [1], propertyRuns: 1, dstSeeds: [1], dstSteps: 0, machineDepth: 0 },
  results,
  traceability: { clauses: 0, clausesChecked: 0, codeUnits: 0, codeUnitsTraced: 0 },
  checks: {
    byOrigin: Object.fromEntries(CheckOrigin.literals.map((o) => [o, { count: 0, passed: 0 }])),
    independentShare: 0,
  },
  trends: { erosion: 0, verbosity: 0, linesPerClause: 0, buildSeconds: 0, baselineCommit: sha },
  uncertified: { zones: [], lines: 0 },
  issuedAt: "2026-12-09T00:00:00Z",
  reproHash: digest,
  ...extra,
});

const pass: Entry = { verdict: "pass", summary: {} };
const fail: Entry = { verdict: "fail", summary: {} };
const skip = (reason?: string): Entry => ({
  verdict: "skipped",
  summary: {},
  ...(reason === undefined ? {} : { skipped: reason }),
});

/** Every stage gets `base`, except the named overrides. */
const all = (base: Entry, overrides: Record<string, Entry> = {}): Record<string, Entry> =>
  Object.fromEntries(stages.map((stage) => [stage, overrides[stage] ?? base]));

const certOk = (value: unknown): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(Certificate)(value, STRICT));
const reportOk = (value: unknown): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(GateReport)(value, STRICT));

const failure = (over: Record<string, unknown> = {}) => ({
  stage: "unit",
  what: "a test failed",
  findings: [],
  truncated: 0,
  repro: { inputs: {} },
  rerun: "trellis gate --stage unit",
  ...over,
});

describe("ADR-0020 skipped results", () => {
  it("accepts a certificate of passes and not-in-pipeline skips", () => {
    expect(certOk(build(all(skip("not-in-pipeline"), { unit: pass })))).toBe(true);
  });

  it("rejects a skip without a reason", () => {
    expect(certOk(build(all(pass, { unit: skip() })))).toBe(false);
    expect(reportOk(build(all(pass, { unit: skip() }), { failures: [] }))).toBe(false);
  });

  it("rejects a reason on a result that was not skipped", () => {
    const withReason: Entry = { ...pass, skipped: "not-in-pipeline" };
    expect(certOk(build(all(pass, { unit: withReason })))).toBe(false);
    expect(reportOk(build(all(pass, { unit: withReason }), { failures: [] }))).toBe(false);
  });

  it("rejects fail and not-selected in a certificate", () => {
    expect(certOk(build(all(pass, { unit: fail })))).toBe(false);
    expect(certOk(build(all(pass, { unit: skip("not-selected") })))).toBe(false);
  });

  it("accepts fail and not-selected in a report", () => {
    const results = all(skip("not-selected"), { unit: fail });
    expect(reportOk(build(results, { failures: [failure()] }))).toBe(true);
  });

  it("rejects a certificate where every stage is skipped", () => {
    expect(certOk(build(all(skip("not-in-pipeline"))))).toBe(false);
  });
});

describe("ADR-0017 failures", () => {
  const report = (failures: ReadonlyArray<unknown>) =>
    build(all(pass, failures.length === 0 ? {} : { unit: fail }), { failures });

  it("is required on a report and absent from a certificate", () => {
    expect(reportOk(build(all(pass)))).toBe(false);
    expect(reportOk(report([]))).toBe(true);
    expect(certOk(build(all(pass), { failures: [] }))).toBe(false);
  });

  it("caps what at 200 chars", () => {
    expect(reportOk(report([failure({ what: "x".repeat(200) })]))).toBe(true);
    expect(reportOk(report([failure({ what: "x".repeat(201) })]))).toBe(false);
  });

  it("caps findings at 50", () => {
    const findings = (n: number) => Array.from({ length: n }, () => ({ message: "m" }));
    expect(reportOk(report([failure({ findings: findings(50) })]))).toBe(true);
    expect(reportOk(report([failure({ findings: findings(51) })]))).toBe(false);
  });

  it("ties failures to the failed results, once each, in stage order", () => {
    const two = all(pass, { static: fail, dst: fail });
    const ofStage = (stage: string) => failure({ stage });

    expect(reportOk(build(two, { failures: [ofStage("static"), ofStage("dst")] }))).toBe(true);
    expect(reportOk(build(two, { failures: [ofStage("dst"), ofStage("static")] }))).toBe(false);
    expect(reportOk(build(two, { failures: [ofStage("static")] }))).toBe(false);
    expect(reportOk(build(two, { failures: [ofStage("static"), ofStage("static")] }))).toBe(false);
  });

  it("rejects failures on a report with no failed result", () => {
    expect(reportOk(build(all(pass), { failures: [failure()] }))).toBe(false);
  });

  it("rejects a failed result with no failures", () => {
    expect(reportOk(build(all(pass, { unit: fail }), { failures: [] }))).toBe(false);
  });
});
