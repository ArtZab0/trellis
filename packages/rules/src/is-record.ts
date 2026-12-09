import { Predicate } from "effect";

/** True for a plain JSON-like object: not an array, not `null`, not a primitive. */
export const isRecord = (u: unknown): u is Record<string, unknown> =>
  typeof u === "object" && Predicate.isNotNull(u) && !Array.isArray(u);
