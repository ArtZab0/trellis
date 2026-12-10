import { Schema } from "effect";
import { Count, Instant, Ratio, Text, Tier } from "./common.js";

const Reason = Schema.Struct({ code: Text, message: Text });

/** The output of `decide()` (CONTRACTS §10, ADR-0021). */
export const Decision = Schema.Struct({
  version: Schema.Literal(1),
  outcome: Schema.Literals(["auto-approve", "needs-human", "block"]),
  reasons: Schema.NonEmptyArray(Reason),
  requiredApprovals: Schema.optionalKey(
    Schema.Struct({ count: Count, reviewers: Schema.Array(Text) }),
  ),
  sampled: Schema.Boolean,
  tier: Tier,
  certificate: Schema.Literals(["present", "absent"]),
});

/** Decoded decision. */
export type Decision = typeof Decision.Type;

const AreaState = Schema.Literals(["supervised", "earned"]);

const TransitionEvent = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("earn"),
    consecutiveCleanMerges: Count,
    minMutationScore: Ratio,
    require: Schema.Array(Schema.Literals(["driver", "properties", "spec-clauses"])),
  }),
  Schema.Struct({
    kind: Schema.Literal("demote"),
    on: Schema.Literals(["escaped_defect", "revert", "incident"]),
    ref: Text,
  }),
]);

/** The trust state of one feature-map area (CONTRACTS §10, ADR-0021). */
export const AreaTrust = Schema.Struct({
  version: Schema.Literal(1),
  area: Text,
  state: AreaState,
  since: Instant,
  log: Schema.Array(
    Schema.Struct({ at: Instant, from: AreaState, to: AreaState, event: TransitionEvent }),
  ),
});

/** Decoded area trust. */
export type AreaTrust = typeof AreaTrust.Type;
