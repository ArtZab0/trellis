import { Context, Effect, Layer, Ref } from "effect";

/** What `SimClock` offers: read simulated time and move it forward. */
export interface SimClockShape {
  readonly now: Effect.Effect<number>;
  readonly advance: (millis: number) => Effect.Effect<void>;
}

/** Deterministic time that moves only when `advance` is called. */
export class SimClock extends Context.Service<SimClock, SimClockShape>()("trellis/SimClock") {}

/** A `SimClock` starting at `startMillis` (default 0). */
export const simClockLayer = (startMillis = 0): Layer.Layer<SimClock> =>
  Layer.effect(
    SimClock,
    Effect.map(Ref.make(startMillis), (ref) => ({
      now: Ref.get(ref),
      advance: (millis: number) => Ref.update(ref, (current) => current + Math.max(0, millis)),
    })),
  );
