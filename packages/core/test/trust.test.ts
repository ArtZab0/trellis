import type { AreaTrust } from "@trellis/schema";
import { sha256 } from "@trellis/schema";
import { describe, expect, it } from "vitest";
import { sampled, transition } from "../src/index.js";

const rules = {
  earn: { consecutiveCleanMerges: 20, minMutationScore: 0.7, require: ["driver" as const] },
  demoteOn: ["revert" as const],
};
const t0 = "2026-01-01T00:00:00.000Z";
const t1 = "2026-02-01T00:00:00.000Z";
const area = (state: AreaTrust["state"]): AreaTrust => ({
  version: 1,
  area: "billing",
  state,
  since: t0,
  log: [],
});
const earn = (n: number, s: number, require: ReadonlyArray<"driver" | "properties">) => ({
  kind: "earn" as const,
  consecutiveCleanMerges: n,
  minMutationScore: s,
  require,
});

describe("sampler (POL-03)", () => {
  it("is deterministic", () => {
    expect(sampled("c1", "a", 0.3)).toBe(sampled("c1", "a", 0.3));
  });
  it("hits within +-1% of the rate over 10k seeded inputs", () => {
    for (const rate of [0.05, 0.25, 0.5]) {
      let hits = 0;
      for (let i = 0; i < 10_000; i++) {
        if (sampled(sha256(`seed-${String(i)}`).slice(7, 47), "billing", rate)) hits++;
      }
      expect(Math.abs(hits / 10_000 - rate)).toBeLessThanOrEqual(0.01);
    }
  });
  it("never hits at 0 and always at 1", () => {
    expect(sampled("c", "a", 0)).toBe(false);
    expect(sampled("c", "a", 1)).toBe(true);
  });
});

describe("transition", () => {
  it("earns when criteria are met and logs the event", () => {
    const e = earn(20, 0.8, ["driver", "properties"]);
    const next = transition(area("supervised"), e, t1, rules);
    expect(next.state).toBe("earned");
    expect(next.since).toBe(t1);
    expect(next.log).toEqual([{ at: t1, from: "supervised", to: "earned", event: e }]);
  });
  it("does not earn below criteria", () => {
    const s = area("supervised");
    expect(transition(s, earn(19, 0.8, ["driver"]), t1, rules)).toBe(s);
    expect(transition(s, earn(20, 0.6, ["driver"]), t1, rules)).toBe(s);
    expect(transition(s, earn(20, 0.8, ["properties"]), t1, rules)).toBe(s);
  });
  it("demotes on a listed event only", () => {
    const e = { kind: "demote" as const, on: "revert" as const, ref: "abc" };
    const next = transition(area("earned"), e, t1, rules);
    expect(next.state).toBe("supervised");
    expect(next.log).toHaveLength(1);
    const s = area("earned");
    expect(transition(s, { ...e, on: "incident" }, t1, rules)).toBe(s);
  });
  it("ignores events that do not apply to the current state", () => {
    const s = area("supervised");
    expect(transition(s, { kind: "demote", on: "revert", ref: "x" }, t1, rules)).toBe(s);
  });
});
