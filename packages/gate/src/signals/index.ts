import type { Tier } from "@trellis/core";
import { Option } from "effect";
import type { Diff } from "../diff.js";
import { scopeNarrow, thresholdRaise, tierGlobEdit } from "./config.js";
import { dependencyAdd, envVarAdd, lockfileChange, migrationAdd } from "./files.js";
import { maxPrLines } from "./size.js";
import { assertionRemoval, suppression, testDeletion } from "./tests.js";
import type { Detector, Limits, SignalName } from "./types.js";

export type { Detector, Finding, Limits, SignalName } from "./types.js";

/** Every detector, keyed by signal name. */
export const detectors: Readonly<Record<SignalName, Detector>> = {
  "test-deletion": testDeletion,
  "assertion-removal": assertionRemoval,
  suppression,
  "threshold-raise": thresholdRaise,
  "scope-narrow": scopeNarrow,
  "tier-glob-edit": tierGlobEdit,
  "dependency-add": dependencyAdd,
  "lockfile-change": lockfileChange,
  "migration-add": migrationAdd,
  "env-var-add": envVarAdd,
  "max-pr-lines": maxPrLines,
};

/** The signals that fired for a diff, in a fixed order, each with its tier and reason. */
export const detectSignals = (
  diff: Diff,
  limits: Limits,
): ReadonlyArray<{ readonly signal: SignalName; readonly tier: Tier; readonly reason: string }> =>
  Object.entries(detectors).flatMap(([signal, detect]) =>
    Option.match(detect(diff, limits), {
      onNone: () => [],
      onSome: (finding) => (isSignal(signal) ? [{ signal, ...finding }] : []),
    }),
  );

const isSignal = (name: string): name is SignalName => name in detectors;
