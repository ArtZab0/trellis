import type { AreaTrust, Certificate, Constitution } from "@trellis/schema";
import { Option } from "effect";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type DecideInput, decide, outcomeRank, type Tier } from "../src/index.js";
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

const certificate = (verdict: "pass" | "skipped"): Certificate => {
  const summary = { total: 1, passed: 1, failed: 0, skipped: 0, durationMs: 1 };
  const result =
    verdict === "pass" ? { verdict, summary } : { verdict, skipped: "not-in-pipeline", summary };

  return {
    results: { unit: result, static: { verdict: "pass", summary } },
  } as unknown as Certificate;
};

type Cert = "none" | "pass" | "skipped";

const input = (
  tier: Tier,
  trust: "supervised" | "earned",
  cert: Cert,
  breakerOpen: boolean,
  automerge: readonly [boolean, boolean] = [true, true],
): DecideInput => ({
  tier,
  certificate: cert === "none" ? Option.none() : Option.some(certificate(cert)),
  requiredStages: ["unit"],
  areas: [area(trust)],
  breakerOpen,
  verifierAdvice: Option.none(),
  constitution: constitution(...automerge),
  paths: ["src/x.ts"],
  sampleHit: true,
});

const expected = (tier: Tier, trust: string, cert: Cert, breaker: boolean): string => {
  if (cert !== "pass") return "block";

  if (breaker || tier >= 2) return "needs-human";

  return tier === 0 || trust === "earned" ? "auto-approve" : "needs-human";
};

describe("decide (POL-01)", () => {
  const tiers: Tier[] = [0, 1, 2, 3];

  for (const tier of tiers) {
    for (const trust of ["supervised", "earned"] as const) {
      for (const cert of ["none", "pass", "skipped"] as const) {
        for (const breaker of [false, true]) {
          it(`tier ${String(tier)} ${trust} cert=${cert} breaker=${String(breaker)}`, () => {
            const decision = decide(input(tier, trust, cert, breaker));
            expect(decision.outcome).toBe(expected(tier, trust, cert, breaker));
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

const arbInput = fc
  .record({
    tier: fc.constantFrom<Tier>(0, 1, 2, 3),
    trust: fc.constantFrom("supervised", "earned"),
    cert: fc.constantFrom<Cert>("none", "pass", "skipped"),
    breaker: fc.boolean(),
    tier0: fc.boolean(),
    advice: fc.constantFrom("approve", "reject", "escalate", undefined),
  })
  // A sane constitution never automerges tier 1 while forbidding tier 0.
  .map((v) => ({ ...v, tier1: v.tier0 }));

const rank = (d: DecideInput): number => outcomeRank(decide(d).outcome);

describe("decide monotonicity (POL-02)", () => {
  it("never gets more permissive with a higher tier, less trust, advice or an open breaker", () => {
    fc.assert(
      fc.property(arbInput, fc.constantFrom<Tier>(0, 1, 2, 3), (v, higher) => {
        const base = input(v.tier, v.trust, v.cert, v.breaker, [v.tier0, v.tier1]);
        const withAdvice = (d: DecideInput, a: string | undefined): DecideInput => ({
          ...d,
          verifierAdvice: a === undefined ? Option.none() : Option.some(a as "reject"),
        });
        const start = withAdvice(base, v.advice);
        const raised = { ...start, tier: Math.max(v.tier, higher) as Tier };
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
