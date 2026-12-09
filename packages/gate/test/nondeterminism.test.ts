import { Clock, Effect, Random } from "effect";
import { HttpClient } from "effect/http";
import { SimClock } from "@trellis/dst";
import { describe, expect, it } from "vitest";
import type { Stage } from "../src/index.js";
import { baseRun, execute } from "./helpers.js";

const custom = (name: Stage["name"], run: Stage["run"]): Stage => ({
  name,
  inputs: () => Effect.succeed([]),
  run,
});

const clockReader = custom("unit", () =>
  Effect.map(Clock.currentTimeMillis, () => ({ verdict: "pass", summary: {} })),
);

const networkCaller = custom("static", () =>
  Effect.map(Effect.orDie(HttpClient.get("https://example.com/")), () => ({
    verdict: "pass",
    summary: {},
  })),
);

const deterministic = custom("dst", () =>
  Effect.gen(function* () {
    const clock = yield* SimClock;
    yield* clock.advance(5);
    const now = yield* clock.now;
    const roll = yield* Random.nextIntBetween(0, 1000);

    return { verdict: "pass", summary: { now, roll } };
  }),
);

describe("GATE-02 nondeterminism fails a stage", () => {
  it("a planted Clock read and a planted HttpClient request each fail with a nondeterminism finding", async () => {
    const report = await execute(baseRun([clockReader, networkCaller, deterministic]));

    expect(report.results.unit.verdict).toBe("fail");
    expect(report.results.static.verdict).toBe("fail");
    expect(report.results.dst.verdict).toBe("pass");
    expect(report.failures.map((failure) => failure.stage)).toEqual(["static", "unit"]);

    const rules = Object.fromEntries(
      report.failures.map((failure) => [failure.stage, failure.findings[0]?.rule]),
    );

    expect(rules).toEqual({ static: "nondeterminism-network", unit: "nondeterminism-clock" });
  });

  it("the SimClock and seeded Random stage passes with the same numbers every run", async () => {
    const first = await execute(baseRun([deterministic], 7));
    const second = await execute(baseRun([deterministic], 7));
    const other = await execute(baseRun([deterministic], 8));

    expect(first.results.dst).toEqual(second.results.dst);
    expect(first.results.dst.summary).toMatchObject({ now: 5 });
    expect(first.results.dst).not.toEqual(other.results.dst);
  });

  it("a stage that catches the tripwire defect and returns pass still fails", async () => {
    const swallowing = custom("unit", () =>
      Effect.exit(Clock.currentTimeMillis).pipe(
        Effect.map(() => ({ verdict: "pass", summary: {} })),
      ),
    );
    const catching = custom("static", () =>
      Clock.currentTimeMillis.pipe(
        Effect.catchCause(() => Effect.succeed(0)),
        Effect.map(() => ({ verdict: "pass", summary: {} })),
      ),
    );
    const caughtNetwork = custom("dst", () =>
      HttpClient.get("https://example.com/").pipe(
        Effect.catchCause(() => Effect.succeed({ verdict: "pass", summary: {} })),
        Effect.map(() => ({ verdict: "pass", summary: {} })),
      ),
    );
    const report = await execute(baseRun([swallowing, catching, caughtNetwork]));

    expect(
      [report.results.unit, report.results.static, report.results.dst].map((r) => r.verdict),
    ).toEqual(["fail", "fail", "fail"]);
    expect(
      Object.fromEntries(
        report.failures.map((failure) => [failure.stage, failure.findings[0]?.rule]),
      ),
    ).toEqual({
      unit: "nondeterminism-clock",
      static: "nondeterminism-clock",
      dst: "nondeterminism-network",
    });
  });

  it("the unsafe nanos and monotonic reads fail the stage too", async () => {
    const reads: ReadonlyArray<Effect.Effect<unknown>> = [
      Clock.clockWith((clock) => Effect.sync(() => clock.currentTimeNanosUnsafe())),
      Clock.clockWith((clock) => Effect.sync(() => clock.monotonicTimeNanosUnsafe())),
      Clock.clockWith((clock) => Effect.sync(() => clock.currentTimeMillisUnsafe())),
      Clock.monotonicTimeNanos,
    ];

    for (const read of reads) {
      const stage = custom("unit", () =>
        Effect.map(read, () => ({ verdict: "pass", summary: {} })),
      );
      const report = await execute(baseRun([stage]));

      expect(report.failures[0]?.findings[0]?.rule).toBe("nondeterminism-clock");
    }
  });

  it("a stage that trips a wire and then dies with another defect stays a defect", async () => {
    const mixed = custom("unit", () =>
      Effect.exit(Clock.currentTimeMillis).pipe(
        Effect.flatMap(() => Effect.die(new Error("boom"))),
      ),
    );

    await expect(execute(baseRun([mixed]))).rejects.toThrow("boom");
  });

  it("any other defect stays a defect", async () => {
    const boom = custom("unit", () => Effect.die(new Error("boom")));

    await expect(execute(baseRun([boom]))).rejects.toThrow("boom");
  });
});
