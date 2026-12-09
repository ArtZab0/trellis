import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { runGate } from "../src/index.js";
import { baseRun, execute, fsLayer, stageOf } from "./helpers.js";

const attempt = (seed: number) =>
  Effect.runPromise(
    Effect.result(runGate(baseRun([stageOf("unit")], seed)).pipe(Effect.provide(fsLayer))),
  );

describe("gate seeds are 32-bit unsigned integers", () => {
  it("accepts both ends of the range", async () => {
    expect((await execute(baseRun([stageOf("unit")], 0))).results.unit.verdict).toBe("pass");
    expect((await execute(baseRun([stageOf("unit")], 4294967295))).results.unit.verdict).toBe(
      "pass",
    );
  });

  it("rejects 2^32, negatives and non-integers instead of aliasing them onto another seed", async () => {
    for (const seed of [4294967296, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER]) {
      expect((await attempt(seed))._tag).toBe("Failure");
    }
  });
});
