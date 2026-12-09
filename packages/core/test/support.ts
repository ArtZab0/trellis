import { type GateReport, GateReportShape, StageName } from "@trellis/schema";
import { Arbitrary, Effect, Result } from "effect";
import { expect } from "vitest";
import { type Contract, parseContract, printContract } from "../src/index.js";

/** The fixed seed every property test in this package uses (ADR-0001). */
export const SEED = 20261125;

/** 1,000 runs at {@link SEED}. */
export const RUNS = { runs: 1000, seed: SEED };

/** Checks `property` over values generated from `contract`'s Schema; resolves to the run's tag. */
export const check = <A>(contract: Contract<A>, property: (value: A) => void): Promise<string> =>
  Effect.runPromise(
    Arbitrary.checkEffect(
      Arbitrary.schema(contract.schema),
      (value) => {
        property(value);

        return true;
      },
      RUNS,
    ),
  ).then((result) => result._tag);

const defaultFailure: GateReport["failures"][number] = {
  stage: "static",
  what: "failed",
  findings: [],
  truncated: 0,
  repro: { inputs: {} },
  rerun: "trellis gate --stage static",
};

const repairFailures = (report: typeof GateReportShape.Type): GateReport => {
  const failed = StageName.literals.filter((name) => report.results[name].verdict === "fail");

  return {
    ...report,
    failures: failed.map((stage, index) => ({
      ...(report.failures[index % Math.max(1, report.failures.length)] ?? defaultFailure),
      stage,
    })),
  };
};

/**
 * Like {@link check}, for `GateReport` values generated from the unchecked shape and repaired so
 * `failures` matches `results` (random values almost never satisfy that cross-field rule).
 */
export const checkGateReport = (property: (value: GateReport) => void): Promise<string> =>
  Effect.runPromise(
    Arbitrary.checkEffect(
      Arbitrary.schema(GateReportShape),
      (value) => {
        property(repairFailures(value));

        return true;
      },
      RUNS,
    ),
  ).then((result) => result._tag);

/** CORE-01: `parse(print(x))` equals `x` for generated values of `contract`. */
export const roundTrips = <A>(contract: Contract<A>): Promise<string> =>
  check(contract, (value) => {
    const parsed = parseContract(contract, "generated.yaml", printContract(contract, value));
    expect(Result.isSuccess(parsed) ? parsed.success : parsed.failure).toEqual(value);
  });
