import { Clock, Effect, Layer } from "effect";
import { HttpClient } from "effect/http";
import { NondeterminismDefect } from "./errors.js";

const clockRead = (method: string) =>
  Effect.die(new NondeterminismDefect({ source: "clock", detail: `Clock.${method} was read` }));

const clockReadSync = (method: string): number => Effect.runSync(clockRead(method));

/** Replaces Effect's built-in `Clock`: any read dies with a `NondeterminismDefect`. */
export const clockTripwireLayer: Layer.Layer<never> = Layer.succeed(Clock.Clock, {
  currentTimeMillis: clockRead("currentTimeMillis"),
  currentTimeNanos: clockRead("currentTimeNanos"),
  monotonicTimeNanos: clockRead("monotonicTimeNanos"),
  currentTimeMillisUnsafe: () => clockReadSync("currentTimeMillisUnsafe"),
  currentTimeNanosUnsafe: () => BigInt(clockReadSync("currentTimeNanosUnsafe")),
  monotonicTimeNanosUnsafe: () => BigInt(clockReadSync("monotonicTimeNanosUnsafe")),
  sleep: () => clockRead("sleep"),
});

const networkTripwire = HttpClient.make((request) =>
  Effect.die(
    new NondeterminismDefect({ source: "network", detail: `${request.method} ${request.url}` }),
  ),
);

/**
 * An `HttpClient` whose every request dies with a network `NondeterminismDefect`. Request tracing
 * is switched off so the request path never reads the (tripwired) `Clock` before this fires.
 */
export const httpTripwireLayer: Layer.Layer<HttpClient.HttpClient> = Layer.merge(
  Layer.succeed(HttpClient.HttpClient, networkTripwire),
  Layer.succeed(HttpClient.TracerDisabledWhen, () => true),
);
