import { Effect, Ref } from "effect";
import type { NondeterminismDefect } from "./errors.js";

/** What a trip log offers: record a tripwire trip (synchronously) and read what was recorded. */
export interface TripLogShape {
  readonly record: (defect: NondeterminismDefect) => void;
  readonly trips: Effect.Effect<ReadonlyArray<NondeterminismDefect>>;
}

/**
 * A fresh, empty per-stage trip log. A stage can catch the defect a tripwire dies with, so the
 * runner reads this record afterwards and fails the stage if anything was recorded.
 */
export const makeTripLog: Effect.Effect<TripLogShape> = Effect.map(
  Ref.make<ReadonlyArray<NondeterminismDefect>>([]),
  (ref) => ({
    record: (defect) => {
      Effect.runSync(Ref.update(ref, (trips) => [...trips, defect]));
    },
    trips: Ref.get(ref),
  }),
);
