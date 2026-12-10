import { sha256 } from "@trellis/schema";
import { describe, expect, it } from "vitest";
import { countCoverage } from "../src/provenance/coverage.js";
import { computeOrigin } from "../src/provenance/origin.js";
import type { OriginEvidence } from "../src/provenance/origin.js";

const none: ReadonlySet<string> = new Set();
const contentDigest = sha256("test('x', () => {})");

const evidence = (patch: Partial<OriginEvidence>): OriginEvidence => ({
  contentDigest,
  specGeneratedDigests: none,
  externalSuiteDigests: none,
  isReferenceRun: false,
  lastChangeInConstitutionPr: false,
  ...patch,
});

describe("GATE-08 provenance fixtures", () => {
  it("reports an implementer-added test as implementer", () => {
    expect(computeOrigin(evidence({}))).toBe("implementer");
  });

  it("reports the same file as human after a constitution PR", () => {
    expect(computeOrigin(evidence({ lastChangeInConstitutionPr: true }))).toBe("human");
  });

  it("reports spec-compiler output as spec-generated", () => {
    const origin = computeOrigin(evidence({ specGeneratedDigests: new Set([contentDigest]) }));

    expect(origin).toBe("spec-generated");
  });

  it("leaves a clause covered only by implementer tests uncovered", () => {
    const result = countCoverage(
      ["A-1", "A-2"],
      [
        { origin: "implementer", clauses: ["A-1", "A-2"] },
        { origin: "human", clauses: ["A-2"] },
      ],
    );

    expect(result.uncovered).toEqual(["A-1"]);
    expect(result.covered).toEqual(["A-2"]);
  });
});
