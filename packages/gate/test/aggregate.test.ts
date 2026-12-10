import { describe, expect, it } from "vitest";
import { checksOf } from "../src/provenance/aggregate.js";

describe("checksOf", () => {
  it("is all zero without origin keys", () => {
    const checks = checksOf({ tests: 3 });

    expect(checks.independentShare).toBe(0);
    expect(checks.byOrigin.implementer).toEqual({ count: 0, passed: 0 });
  });

  it("counts failing independent checks in the share (independent / all, not passed)", () => {
    const checks = checksOf({
      "origin.implementer.count": 1,
      "origin.implementer.passed": 1,
      "origin.human.count": 3,
      "origin.human.passed": 0,
    });

    expect(checks.independentShare).toBeCloseTo(0.75);
  });

  it("counts per origin and computes the independent share", () => {
    const checks = checksOf({
      "origin.implementer.count": 6,
      "origin.implementer.passed": 5,
      "origin.human.count": 2,
      "origin.human.passed": 2,
      "origin.spec-generated.count": 2,
      "origin.spec-generated.passed": 1,
    });

    expect(checks.byOrigin.implementer).toEqual({ count: 6, passed: 5 });
    expect(checks.byOrigin["spec-generated"]).toEqual({ count: 2, passed: 1 });
    expect(checks.independentShare).toBeCloseTo(0.4);
  });
});
