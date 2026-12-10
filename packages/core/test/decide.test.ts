import {
  type AreaTrust,
  Certificate,
  CheckOrigin,
  type Constitution,
  StageName,
} from "@trellis/schema";
import { Option, Schema } from "effect";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type DecideInput,
  decide,
  outcomeRank,
  type Tier,
  type VerifierAdvice,
} from "../src/index.js";
import { RUNS } from "./support.js";

const constitution = (tier0: boolean, tier1: boolean): Constitution => ({
  version: 1,
  humans: ["@ArtZab0"],
  paths: { tier3: [".github/**"], tier2: ["packages/schema/**"] },
  trust: {
    earn: { consecutiveCleanMerges: 20, minMutationScore: 0.7, require: ["driver"] },
    demoteOn: ["revert"],
  },
  automerge: { tier0, tier1: tier1 ? { whenArea: "earned", samplingRate: 0.1 } : false },
  breaker: { revertRate7d: 0.1, escapedPer100: 1, changeFailureRate: 0.1, costSpikeMultiple: 3 },
  dependencies: { allow: [], requireTier: 2 },
  uncertifiedZones: [],
  trends: {
    baselineCommits: 10,
    erosionMaxIncrease: 1,
    verbosityMaxIncrease: 1,
    linesPerClauseMax: 50,
    buildSecondsMax: 600,
  },
  prototypes: { globs: [], defaultExpiryDays: 14, flagRequired: true },
  markdown: { agentWritableGlobs: [], maxBytesPerFile: 1000 },
});

const area = (state: "supervised" | "earned"): AreaTrust => ({
  version: 1,
  area: "a",
  state,
  since: "2026-01-01T00:00:00Z",
  log: [],
});

const digest = `sha256:${"a".repeat(64)}`;

const certificate = (verdict: "pass" | "skipped"): Certificate => {
  const summary = { total: 1, passed: 1, failed: 0, skipped: 0, durationMs: 1 };
  const pass = { verdict: "pass", summary };
  const unit = verdict === "pass" ? pass : { verdict, skipped: "not-in-pipeline", summary };

  return Schema.decodeUnknownSync(Certificate)({
    version: 1,
    subject: { repo: "r", commit: "b".repeat(40) },
    inputs: {
      image: digest,
      lockfile: digest,
      configDigest: digest,
      specDigest: digest,
      constitutionDigest: digest,
    },
    bounds: { propertySeeds: [1], propertyRuns: 1, dstSeeds: [1], dstSteps: 0, machineDepth: 0 },
    results: Object.fromEntries(
      StageName.literals.map((name) => [name, name === "unit" ? unit : pass]),
    ),
    traceability: { clauses: 0, clausesChecked: 0, codeUnits: 0, codeUnitsTraced: 0 },
    checks: {
      byOrigin: Object.fromEntries(CheckOrigin.literals.map((o) => [o, { count: 0, passed: 0 }])),
      independentShare: 0,
    },
    trends: {
      erosion: 0,
      verbosity: 0,
      linesPerClause: 0,
      buildSeconds: 0,
      baselineCommit: "b".repeat(40),
    },
    uncertified: { zones: [], lines: 0 },
    issuedAt: "2026-01-01T00:00:00Z",
    reproHash: digest,
  });
};

type Cert = "none" | "pass" | "skipped";

const input = (
  tier: Tier,
  trust: "supervised" | "earned",
  cert: Cert,
  breakerOpen: boolean,
  automerge: readonly [boolean, boolean] = [true, true],
  advice?: VerifierAdvice,
): DecideInput => ({
  tier,
  certificate: cert === "none" ? Option.none() : Option.some(certificate(cert)),
  requiredStages: ["unit"],
  areas: [area(trust)],
  breakerOpen,
  verifierAdvice: Option.fromNullishOr(advice),
  constitution: constitution(...automerge),
  paths: ["src/x.ts"],
  owners: ["@ArtZab0"],
  sampleHit: true,
});

/**
 * Independent oracle, written as rules rather than by mirroring decide():
 *  1. No certificate, or the required stage skipped: block.
 *  2. Otherwise an open breaker, or verifier advice reject/escalate: needs-human.
 *  3. Otherwise only these tier/trust/tier0-flag/tier1-flag combinations auto-approve;
 *     every other combination needs a human.
 */
const AUTO_APPROVE = new Set([
  "0/supervised/true/true",
  "0/supervised/true/false",
  "0/earned/true/true",
  "0/earned/true/false",
  "1/earned/true/true",
]);

const expected = (row: {
  readonly tier: Tier;
  readonly trust: string;
  readonly cert: Cert;
  readonly breaker: boolean;
  readonly advice: VerifierAdvice | undefined;
  readonly flags: readonly [boolean, boolean];
}): string => {
  if (row.cert !== "pass") return "block";

  if (row.breaker || row.advice === "reject" || row.advice === "escalate") return "needs-human";

  const key = [row.tier, row.trust, ...row.flags].join("/");

  return AUTO_APPROVE.has(key) ? "auto-approve" : "needs-human";
};

describe("decide (POL-01)", () => {
  const tiers: Tier[] = [0, 1, 2, 3];
  const advices: Array<VerifierAdvice | undefined> = [undefined, "approve", "reject", "escalate"];
  const flagSets: ReadonlyArray<readonly [boolean, boolean]> = [
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ];

  for (const tier of tiers) {
    for (const trust of ["supervised", "earned"] as const) {
      for (const cert of ["none", "pass", "skipped"] as const) {
        for (const breaker of [false, true]) {
          for (const advice of advices) {
            for (const flags of flagSets) {
              const name = `tier ${String(tier)} ${trust} cert=${cert} breaker=${String(breaker)} advice=${String(advice)} flags=${flags.join(",")}`;

              it(name, () => {
                const decision = decide(input(tier, trust, cert, breaker, flags, advice));
                expect(decision.outcome).toBe(
                  expected({ tier, trust, cert, breaker, advice, flags }),
                );
                expect(decision.tier).toBe(tier);
                expect(decision.certificate).toBe(cert === "none" ? "absent" : "present");
                expect(decision.sampled).toBe(decision.outcome === "auto-approve" && tier > 0);
                expect(decision.requiredApprovals !== undefined).toBe(
                  decision.outcome === "needs-human",
                );
              });
            }
          }
        }
      }
    }
  }

  it("blocks with a stage-not-passed reason when a required stage is skipped", () => {
    expect(decide(input(0, "earned", "skipped", false)).reasons[0].code).toBe("stage-not-passed");
  });

  it("needs two approvals under paths.tier3, one otherwise", () => {
    const base = input(3, "earned", "pass", false);
    expect(decide({ ...base, paths: [".github/ci.yml"] }).requiredApprovals?.count).toBe(2);
    expect(decide(base).requiredApprovals?.count).toBe(1);
  });

  it("needs a human when automerge is off or the verifier objects", () => {
    expect(decide(input(0, "earned", "pass", false, [false, true])).outcome).toBe("needs-human");
    expect(decide(input(1, "earned", "pass", false, [true, false])).outcome).toBe("needs-human");
    const advised = {
      ...input(0, "earned", "pass", false),
      verifierAdvice: Option.some("reject" as const),
    };
    expect(decide(advised).outcome).toBe("needs-human");
  });
});

const arbInput = fc.record({
  tier: fc.constantFrom<Tier>(0, 1, 2, 3),
  trust: fc.constantFrom("supervised", "earned"),
  cert: fc.constantFrom<Cert>("none", "pass", "skipped"),
  breaker: fc.boolean(),
  tier0: fc.boolean(),
  tier1: fc.boolean(),
  advice: fc.constantFrom<VerifierAdvice | undefined>("approve", "reject", "escalate", undefined),
});

const rank = (d: DecideInput): number => outcomeRank(decide(d).outcome);

describe("decide monotonicity (POL-02)", () => {
  it("never gets more permissive with a higher tier, less trust, advice or an open breaker", () => {
    fc.assert(
      fc.property(arbInput, fc.constantFrom<Tier>(0, 1, 2, 3), (v, higher) => {
        const base = input(v.tier, v.trust, v.cert, v.breaker, [v.tier0, v.tier1]);
        const withAdvice = (d: DecideInput, a: VerifierAdvice | undefined): DecideInput => ({
          ...d,
          verifierAdvice: Option.fromNullishOr(a),
        });
        const start = withAdvice(base, v.advice);
        const raised = { ...start, tier: higher > v.tier ? higher : v.tier };
        const demoted = { ...start, areas: [area("supervised")] };
        const tripped = { ...start, breakerOpen: true };
        const advised = withAdvice(start, "escalate");
        const skipped = { ...start, certificate: Option.some(certificate("skipped")) };

        for (const worse of [raised, demoted, tripped, advised, skipped]) {
          expect(rank(worse)).toBeGreaterThanOrEqual(rank(start));
        }
      }),
      { numRuns: RUNS.runs, seed: RUNS.seed },
    );
  });
});
