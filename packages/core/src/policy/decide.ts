import type { AreaTrust, Certificate, Constitution, Decision } from "@trellis/schema";
import type { StageName as StageNameSchema } from "@trellis/schema";
import { Option } from "effect";
import { minimatch } from "minimatch";
import type { Tier } from "../tier/tier.js";

/** A verifier's recommendation; it can only raise scrutiny, never lower it (ADR-0003). */
export type VerifierAdvice = "approve" | "reject" | "escalate";

/** Everything `decide()` looks at. Breaker state, sampler hit and area trust are computed elsewhere. */
export interface DecideInput {
  readonly tier: Tier;
  readonly certificate: Option.Option<Certificate>;
  /** Stages the tier requires; a `skipped` or missing one counts as not passed (ADR-0020). */
  readonly requiredStages: ReadonlyArray<StageName>;
  /** Trust of every area the change touches. */
  readonly areas: ReadonlyArray<AreaTrust>;
  readonly breakerOpen: boolean;
  readonly verifierAdvice: Option.Option<VerifierAdvice>;
  readonly constitution: Constitution;
  readonly paths: ReadonlyArray<string>;
  /** CODEOWNERS owners of the changed paths; they become the required reviewers. */
  readonly owners: ReadonlyArray<string>;
  /** True when the deterministic sampler picked this change for audit. */
  readonly sampleHit: boolean;
}

type StageName = typeof StageNameSchema.Type;

type Outcome = Decision["outcome"];

type Reason = Decision["reasons"][number];

const RANK: Readonly<Record<Outcome, number>> = { "auto-approve": 0, "needs-human": 1, block: 2 };

const reason = (code: string, message: string): Reason => ({ code, message });

const touchesTier3 = (input: DecideInput): boolean =>
  input.paths.some((path) =>
    input.constitution.paths.tier3.some((glob) => minimatch(path, glob, { dot: true })),
  );

const notPassed = (input: DecideInput, certificate: Certificate): ReadonlyArray<StageName> =>
  input.requiredStages.filter((stage) => certificate.results[stage].verdict !== "pass");

const tierReasons = (input: DecideInput): ReadonlyArray<Reason> => {
  const { tier, constitution, areas } = input;

  if (tier >= 2)
    return [reason("tier-requires-human", `Tier ${String(tier)} always needs a human.`)];

  if (tier === 0) {
    return constitution.automerge.tier0
      ? []
      : [reason("automerge-disabled", "Tier 0 automerge is off.")];
  }

  if (constitution.automerge.tier1 === false || !constitution.automerge.tier0) {
    return [reason("automerge-disabled", "Tier 1 automerge is off.")];
  }

  return areas.length > 0 && areas.every((area) => area.state === "earned")
    ? []
    : [reason("area-supervised", "A touched area has not earned trust.")];
};

const blockReasons = (input: DecideInput): ReadonlyArray<Reason> =>
  Option.match(input.certificate, {
    onNone: () => [reason("certificate-absent", "No certificate.")],
    onSome: (certificate) =>
      notPassed(input, certificate).map((stage) =>
        reason("stage-not-passed", `Required stage ${stage} did not pass.`),
      ),
  });

const humanReasons = (input: DecideInput): ReadonlyArray<Reason> => [
  ...tierReasons(input),
  ...(input.breakerOpen ? [reason("breaker-open", "The circuit breaker is open.")] : []),
  ...(Option.exists(input.verifierAdvice, (advice) => advice !== "approve")
    ? [reason("verifier-advice", "The verifier advised against auto-approval.")]
    : []),
];

/**
 * The merge decision for one change (ADR-0021). Pure. Each reason can only raise the outcome:
 * an absent certificate or a required stage that is not `pass` blocks; a tier, an area,
 * automerge settings, an open breaker or verifier advice need a human; otherwise auto-approve.
 * Tier 3 changes under `paths.tier3` need two approvals, other human decisions one.
 */
export const decide = (input: DecideInput): Decision => {
  const blocks = blockReasons(input);

  const humans = humanReasons(input);

  const outcome: Outcome =
    blocks.length > 0 ? "block" : humans.length > 0 ? "needs-human" : "auto-approve";

  const [first, ...rest] = [...blocks, ...humans];

  const base = {
    version: 1,
    outcome,
    reasons: [first ?? reason("auto-approved", "Every check allows auto-approval."), ...rest],
    sampled: outcome === "auto-approve" && input.tier > 0 && input.sampleHit,
    tier: input.tier,
    certificate: Option.isSome(input.certificate) ? "present" : "absent",
  } as const;

  return outcome === "needs-human"
    ? {
        ...base,
        requiredApprovals: {
          count: input.tier === 3 && touchesTier3(input) ? 2 : 1,
          reviewers: input.owners,
        },
      }
    : base;
};

/** Orders outcomes by permissiveness: higher is stricter. */
export const outcomeRank = (outcome: Outcome): number => RANK[outcome];
