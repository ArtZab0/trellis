import type { Tier } from "@trellis/core";
import type { Option } from "effect";
import type { Diff } from "../diff.js";

/** The diff-intent signals of the classify stage (docs/components/03-gate-and-certificate.md). */
export type SignalName =
  | "test-deletion"
  | "assertion-removal"
  | "suppression"
  | "threshold-raise"
  | "scope-narrow"
  | "tier-glob-edit"
  | "dependency-add"
  | "lockfile-change"
  | "migration-add"
  | "env-var-add"
  | "max-pr-lines";

/** A signal that fired: the tier it raises the PR to and why. */
export interface Finding {
  readonly tier: Tier;
  readonly reason: string;
}

/** Project limits the detectors compare against. */
export interface Limits {
  readonly maxPrLines: number;
}

/** A pure detector: `some` when its signal is present in the diff. */
export type Detector = (diff: Diff, limits: Limits) => Option.Option<Finding>;
