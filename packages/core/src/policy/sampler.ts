import { sha256 } from "@trellis/schema";

const BUCKETS = 10_000;

/** Bucket in [0, 10000) for a commit and area: first 32 bits of sha256(commit + area) mod 10000. */
export const sampleBucket = (commit: string, area: string): number =>
  Number.parseInt(sha256(`${commit}${area}`).slice("sha256:".length, "sha256:".length + 8), 16) %
  BUCKETS;

/** True when the change is picked for audit; deterministic in (commit, area, rate). */
export const sampled = (commit: string, area: string, rate: number): boolean =>
  sampleBucket(commit, area) < Math.round(rate * BUCKETS);
