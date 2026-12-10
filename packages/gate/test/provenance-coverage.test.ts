import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { countCoverage } from "../src/provenance/coverage.js";
import { isIndependent } from "../src/provenance/origin.js";
import type { CheckEvidence } from "../src/provenance/coverage.js";

const origin = fc.constantFrom(
  "spec-generated",
  "external-suite",
  "reference",
  "human",
  "implementer",
);
const clause = fc.constantFrom("A-1", "A-2", "B-1", "B-2");
const check: fc.Arbitrary<CheckEvidence> = fc.record({
  origin,
  clauses: fc.array(clause, { maxLength: 4 }),
});
const checks = fc.array(check, { maxLength: 12 });
const clauses = fc.array(clause, { maxLength: 6 });

describe("countCoverage", () => {
  it("never lets implementer checks cover a clause", () => {
    fc.assert(
      fc.property(clauses, checks, (cs, all) => {
        const independentOnly = all.filter((c) => isIndependent(c.origin));
        const a = countCoverage(cs, all);
        const b = countCoverage(cs, independentOnly);
        expect(a.covered).toEqual(b.covered);
        expect(a.uncovered).toEqual(b.uncovered);
      }),
    );
  });

  it("partitions clauses and keeps the share in [0, 1]", () => {
    fc.assert(
      fc.property(clauses, checks, (cs, all) => {
        const r = countCoverage(cs, all);
        expect([...r.covered, ...r.uncovered].sort()).toEqual(Array.from(new Set(cs)).sort());
        expect(r.independentShare).toBeGreaterThanOrEqual(0);
        expect(r.independentShare).toBeLessThanOrEqual(1);
        expect(Object.values(r.byOrigin).reduce((x, y) => x + y, 0)).toBe(all.length);
      }),
    );
  });

  it("leaves an implementer-only clause uncovered", () => {
    const r = countCoverage(["A-1"], [{ origin: "implementer", clauses: ["A-1"] }]);
    expect(r.uncovered).toEqual(["A-1"]);
    expect(r.independentShare).toBe(0);
  });

  it("covers a clause with a human check", () => {
    const r = countCoverage(["A-1"], [{ origin: "human", clauses: ["A-1"] }]);
    expect(r.covered).toEqual(["A-1"]);
    expect(r.independentShare).toBe(1);
  });
});
