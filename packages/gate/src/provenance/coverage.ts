import type { CheckOrigin } from "@trellis/schema";

type Origin = typeof CheckOrigin.Type;

/** One check and the spec clauses it exercises. */
export interface CheckEvidence {
  readonly origin: Origin;
  readonly clauses: ReadonlyArray<string>;
}

/** Clause coverage counted from independent origins only (ADR-0011). */
export interface Coverage {
  /** Clauses with at least one independent check. */
  readonly covered: ReadonlyArray<string>;
  /** Clauses with no independent check, including implementer-only ones. */
  readonly uncovered: ReadonlyArray<string>;
  /** Checks per origin. */
  readonly byOrigin: Readonly<Record<Origin, number>>;
  /** Independent checks over all checks; 0 when there are none. */
  readonly independentShare: number;
}

/** Whether an origin counts toward the guarantee: everything except `implementer`. */
export const isIndependent = (origin: Origin): boolean => origin !== "implementer";

const emptyCounts = (): Record<Origin, number> => ({
  "spec-generated": 0,
  "external-suite": 0,
  reference: 0,
  human: 0,
  implementer: 0,
});

/** Count coverage of `clauses` by `checks`; implementer checks never cover a clause. */
export const countCoverage = (
  clauses: ReadonlyArray<string>,
  checks: ReadonlyArray<CheckEvidence>,
): Coverage => {
  const byOrigin = emptyCounts();
  const independentClauses = new Set<string>();

  for (const check of checks) {
    byOrigin[check.origin] += 1;
    if (isIndependent(check.origin)) {
      for (const clause of check.clauses) independentClauses.add(clause);
    }
  }

  const unique = Array.from(new Set(clauses));
  const independent = checks.filter((check) => isIndependent(check.origin)).length;

  return {
    covered: unique.filter((clause) => independentClauses.has(clause)),
    uncovered: unique.filter((clause) => !independentClauses.has(clause)),
    byOrigin,
    independentShare: checks.length === 0 ? 0 : independent / checks.length,
  };
};
