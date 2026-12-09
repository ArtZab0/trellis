import { Clock, Effect, Layer } from "effect";
import { HttpClient } from "effect/http";
import { NondeterminismDefect, type NondeterminismSource } from "./errors.js";
import type { TripLogShape } from "./trip-log.js";

const trip = (log: TripLogShape, source: NondeterminismSource, detail: string) => {
  const defect = new NondeterminismDefect({ source, detail });

  log.record(defect);

  return defect;
};

const clockRead = (log: TripLogShape, method: string) =>
  Effect.suspend(() => Effect.die(trip(log, "clock", `Clock.${method} was read`)));

const clockReadSync = (log: TripLogShape, method: string): number =>
  Effect.runSync(clockRead(log, method));

/**
 * Replaces Effect's built-in `Clock`: any read records a trip in `log` and dies with a
 * `NondeterminismDefect`.
 */
export const clockTripwireLayer = (log: TripLogShape): Layer.Layer<never> =>
  Layer.succeed(Clock.Clock, {
    currentTimeMillis: clockRead(log, "currentTimeMillis"),
    currentTimeNanos: clockRead(log, "currentTimeNanos"),
    monotonicTimeNanos: clockRead(log, "monotonicTimeNanos"),
    currentTimeMillisUnsafe: () => clockReadSync(log, "currentTimeMillisUnsafe"),
    currentTimeNanosUnsafe: () => BigInt(clockReadSync(log, "currentTimeNanosUnsafe")),
    monotonicTimeNanosUnsafe: () => BigInt(clockReadSync(log, "monotonicTimeNanosUnsafe")),
    sleep: () => clockRead(log, "sleep"),
  });

const networkTripwire = (log: TripLogShape) =>
  HttpClient.make((request) =>
    Effect.suspend(() => Effect.die(trip(log, "network", `${request.method} ${request.url}`))),
  );

/**
 * An `HttpClient` whose every request records a trip in `log` and dies with a network
 * `NondeterminismDefect`. Request tracing is switched off so the request path never reads the
 * (tripwired) `Clock` first.
 */
export const httpTripwireLayer = (log: TripLogShape): Layer.Layer<HttpClient.HttpClient> =>
  Layer.merge(
    Layer.succeed(HttpClient.HttpClient, networkTripwire(log)),
    Layer.succeed(HttpClient.TracerDisabledWhen, () => true),
  );
