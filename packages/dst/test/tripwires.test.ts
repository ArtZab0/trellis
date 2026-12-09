import { Cause, Clock, Effect, Exit, Result } from "effect";
import { HttpClient } from "effect/http";
import { describe, expect, it } from "vitest";
import {
  clockTripwireLayer,
  convertNondeterminism,
  httpTripwireLayer,
  NondeterminismError,
} from "../src/index.js";

const outcome = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.exit(effect));

const converted = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.result(convertNondeterminism(effect)));

describe("DST-01 clock tripwire", () => {
  it("a planted built-in Clock read dies, and the helper makes it a typed NondeterminismError", async () => {
    const planted = Clock.currentTimeMillis.pipe(Effect.provide(clockTripwireLayer));
    const exit = await outcome(planted);
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);

    const result = await converted(planted);
    expect(Result.isFailure(result) ? result.failure : undefined).toEqual(
      new NondeterminismError({ source: "clock", detail: "Clock.currentTimeMillis was read" }),
    );
  });

  it("trips on nanos, sleep and the synchronous reads too", async () => {
    const reads = [
      Clock.currentTimeNanos,
      Effect.sleep(10),
      Clock.clockWith((clock) => Effect.sync(() => clock.currentTimeMillisUnsafe())),
    ];

    for (const read of reads) {
      const result = await converted(read.pipe(Effect.provide(clockTripwireLayer)));
      expect(Result.isFailure(result) ? result.failure._tag : "no failure").toBe(
        "NondeterminismError",
      );
    }
  });

  it("an unrelated defect is not converted", async () => {
    const boom = new Error("boom");
    const exit = await Effect.runPromise(Effect.exit(convertNondeterminism(Effect.die(boom))));

    expect(Exit.isFailure(exit)).toBe(true);
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    expect(Exit.isFailure(exit) && Cause.findDie(exit.cause)._tag === "Success").toBe(true);
    expect(Exit.isFailure(exit) && Cause.findError(exit.cause)._tag === "Failure").toBe(true);
  });

  it("typed failures and successes pass through unchanged", async () => {
    const failed = await converted(Effect.fail("nope"));
    expect(Result.isFailure(failed) ? failed.failure : undefined).toBe("nope");

    const ok = await converted(Effect.succeed(7));
    expect(Result.isSuccess(ok) ? ok.success : undefined).toBe(7);
  });
});

describe("DST-02 http tripwire", () => {
  it("every request becomes a NondeterminismError naming the request", async () => {
    const request = HttpClient.get("https://example.test/a").pipe(
      Effect.provide(httpTripwireLayer),
    );
    const result = await converted(request);

    expect(Result.isFailure(result) ? result.failure : undefined).toEqual(
      new NondeterminismError({ source: "network", detail: "GET https://example.test/a" }),
    );
  });
});
