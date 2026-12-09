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

  it("any other defect stays a defect", async () => {
    const boom = custom("unit", () => Effect.die(new Error("boom")));

    await expect(execute(baseRun([boom]))).rejects.toThrow("boom");
  });
});
