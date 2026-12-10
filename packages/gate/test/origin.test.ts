import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeOrigin, isIndependent } from "../src/provenance/origin.js";
import type { OriginEvidence } from "../src/provenance/origin.js";

const evidence = fc.record({
  contentDigest: fc.constantFrom("a", "b", "c"),
  specGeneratedDigests: fc.uniqueArray(fc.constantFrom("a", "b", "c")).map((x) => new Set(x)),
  externalSuiteDigests: fc.uniqueArray(fc.constantFrom("a", "b", "c")).map((x) => new Set(x)),
  isReferenceRun: fc.boolean(),
  lastChangeInConstitutionPr: fc.boolean(),
});

const none: OriginEvidence = {
  contentDigest: "a",
  specGeneratedDigests: new Set(),
  externalSuiteDigests: new Set(),
  isReferenceRun: false,
  lastChangeInConstitutionPr: false,
};

describe("computeOrigin", () => {
  it("defaults to implementer", () => {
    expect(computeOrigin(none)).toBe("implementer");
    expect(isIndependent(computeOrigin(none))).toBe(false);
  });

  it("is human only via a constitution PR", () => {
    expect(computeOrigin({ ...none, lastChangeInConstitutionPr: true })).toBe("human");
  });

  it("spec-generated beats every other signal", () => {
    expect(
      computeOrigin({
        ...none,
        specGeneratedDigests: new Set(["a"]),
        externalSuiteDigests: new Set(["a"]),
        isReferenceRun: true,
        lastChangeInConstitutionPr: true,
      }),
    ).toBe("spec-generated");
  });

  it("is implementer exactly when no independent signal holds", () => {
    fc.assert(
      fc.property(evidence, (e) => {
        const signal =
          e.specGeneratedDigests.has(e.contentDigest) ||
          e.externalSuiteDigests.has(e.contentDigest) ||
          e.isReferenceRun ||
          e.lastChangeInConstitutionPr;

        expect(computeOrigin(e) === "implementer").toBe(!signal);
        expect(isIndependent(computeOrigin(e))).toBe(signal);
      }),
    );
  });
});
