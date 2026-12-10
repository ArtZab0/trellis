import type { CheckOrigin as CheckOriginSchema, GateReport } from "@trellis/schema";
import type { StageSummary } from "../stage.js";
import { isIndependent } from "./origin.js";

type CheckOrigin = typeof CheckOriginSchema.Type;

type Checks = GateReport["checks"];

const origins: ReadonlyArray<CheckOrigin> = [
  "spec-generated",
  "external-suite",
  "reference",
  "human",
  "implementer",
];

const numberOf = (summary: StageSummary, key: string): number => {
  const value = Number(summary[key] ?? 0);

  return Number.isFinite(value) ? value : 0;
};

/**
 * Check counts per origin, read from the `origin.<name>.count/passed` keys the unit stage records,
 * and the share of checks that are independent (0 when no check ran).
 *
 * `independentShare` = independent checks / all checks, counting every check that ran, passed or
 * failed (not only passed ones): failing independent tests still raise the share.
 */
export const checksOf = (summary: StageSummary): Checks => {
  const entries = origins.map((origin) => ({
    origin,
    count: numberOf(summary, `origin.${origin}.count`),
    passed: numberOf(summary, `origin.${origin}.passed`),
  }));

  const all = entries.reduce((sum, one) => sum + one.count, 0);

  const independent = entries.reduce(
    (sum, one) => sum + (isIndependent(one.origin) ? one.count : 0),
    0,
  );

  return {
    byOrigin: {
      "spec-generated": { count: 0, passed: 0 },
      "external-suite": { count: 0, passed: 0 },
      reference: { count: 0, passed: 0 },
      human: { count: 0, passed: 0 },
      implementer: { count: 0, passed: 0 },
      ...Object.fromEntries(
        entries.map((one) => [one.origin, { count: one.count, passed: one.passed }]),
      ),
    },
    independentShare: all === 0 ? 0 : independent / all,
  };
};
