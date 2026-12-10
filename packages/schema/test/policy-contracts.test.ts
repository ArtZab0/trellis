import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { AreaTrust, Decision } from "../src/index.js";

const STRICT = { onExcessProperty: "error" } as const;
const ok = (s: Schema.Top, v: unknown) =>
  Result.isSuccess(Schema.decodeUnknownResult(s as never)(v, STRICT));

const decision = {
  version: 1,
  outcome: "needs-human",
  reasons: [{ code: "tier-requires-human", message: "tier 2" }],
  requiredApprovals: { count: 1, reviewers: ["@a"] },
  sampled: false,
  tier: 2,
  certificate: "present",
};
const at = "2026-12-10T00:00:00Z";
const trust = {
  version: 1,
  area: "billing",
  state: "supervised",
  since: at,
  log: [
    { at, from: "earned", to: "supervised", event: { kind: "demote", on: "revert", ref: "#12" } },
    {
      at,
      from: "supervised",
      to: "earned",
      event: {
        kind: "earn",
        consecutiveCleanMerges: 10,
        minMutationScore: 0.8,
        require: ["driver"],
      },
    },
  ],
};

describe("Decision", () => {
  it("accepts a valid decision", () => {
    expect(ok(Decision, decision)).toBe(true);
  });
  it("rejects empty reasons", () => {
    expect(ok(Decision, { ...decision, reasons: [] })).toBe(false);
  });
  it("rejects an unknown outcome", () => {
    expect(ok(Decision, { ...decision, outcome: "maybe" })).toBe(false);
  });
  it("rejects unknown keys", () => {
    expect(ok(Decision, { ...decision, extra: 1 })).toBe(false);
  });
  it("rejects a tier outside 0..3", () => {
    expect(ok(Decision, { ...decision, tier: 4 })).toBe(false);
  });
});

describe("AreaTrust", () => {
  it("accepts a valid area trust", () => {
    expect(ok(AreaTrust, trust)).toBe(true);
  });
  it("rejects an unknown state", () => {
    expect(ok(AreaTrust, { ...trust, state: "x" })).toBe(false);
  });
  it("rejects a demote without ref", () => {
    expect(
      ok(AreaTrust, {
        ...trust,
        log: [{ at, from: "earned", to: "supervised", event: { kind: "demote", on: "revert" } }],
      }),
    ).toBe(false);
  });
  it("rejects a bad timestamp", () => {
    expect(ok(AreaTrust, { ...trust, since: "yesterday" })).toBe(false);
  });
});
