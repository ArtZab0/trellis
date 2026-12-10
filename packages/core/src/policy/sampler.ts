import { sha256 } from "@trellis/schema";

const BUCKETS = 10_000;

/** Bucket in [0, 10000) for a PR: first 32 bits of sha256("<prNumber>:<seed>") mod 10000 (ADR-0021). */
export const sampleBucket = (prNumber: number, seed: string): number =>
  Number.parseInt(
    sha256(`${String(prNumber)}:${seed}`).slice("sha256:".length, "sha256:".length + 8),
    16,
  ) % BUCKETS;

/** True when the PR is picked for audit; deterministic in (prNumber, seed, rate). */
export const sampled = (prNumber: number, seed: string, rate: number): boolean =>
  sampleBucket(prNumber, seed) < Math.round(rate * BUCKETS);
