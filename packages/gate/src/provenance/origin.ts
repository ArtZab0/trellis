import type { CheckOrigin as CheckOriginSchema } from "@trellis/schema";

type CheckOrigin = typeof CheckOriginSchema.Type;

/** Facts about one test file; every field is computed by the gate, never declared by the author. */
export interface OriginEvidence {
  readonly contentDigest: string;
  /** Digests of files the spec compiler emitted from approved clauses. */
  readonly specGeneratedDigests: ReadonlySet<string>;
  /** Digests of files in pinned external suites. */
  readonly externalSuiteDigests: ReadonlySet<string>;
  /** True when the check is a differential run against a declared reference. */
  readonly isReferenceRun: boolean;
  /** True when the file's last change is in a constitution-PR commit. */
  readonly lastChangeInConstitutionPr: boolean;
}

/** Computes a check's origin; the first matching rule wins (ADR-0011). */
export const computeOrigin = (evidence: OriginEvidence): CheckOrigin => {
  if (evidence.specGeneratedDigests.has(evidence.contentDigest)) return "spec-generated";

  if (evidence.externalSuiteDigests.has(evidence.contentDigest)) return "external-suite";

  if (evidence.isReferenceRun) return "reference";

  if (evidence.lastChangeInConstitutionPr) return "human";

  return "implementer";
};

/** Only these origins count toward the guarantee. */
export const isIndependent = (origin: CheckOrigin): boolean => origin !== "implementer";
