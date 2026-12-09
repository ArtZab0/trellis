import { Effect, Ref } from "effect";
import fc from "fast-check";
import { StageName } from "@trellis/schema";
import { describe, expect, it } from "vitest";
import { runGate } from "../src/index.js";
import { baseRun, execute, failing, fsLayer, stageOf } from "./helpers.js";

const names = StageName.literals;

const pipeline = (pauses: ReadonlyArray<number>) =>
  names.map((name, index) =>
    stageOf(
      name,
      index % 4 === 0 ? failing(`${name} broke`, 3) : { verdict: "pass", summary: { n: index } },
      pauses[index] ?? 0,
    ),
  );

const completions = async (seed: number) => {
  const pauses = names.map((_, index) => ((seed + 3) * (index + 7)) % 13);
  const order = await Effect.runPromise(Ref.make<ReadonlyArray<string>>([]));
  const stages = pipeline(pauses).map((stage) => ({
    ...stage,
    run: () =>
      Effect.tap(stage.run({ seed: 0 }), () => Ref.update(order, (done) => [...done, stage.name])),
  }));
  const report = await Effect.runPromise(runGate(baseRun(stages)).pipe(Effect.provide(fsLayer)));

  return { report, order: await Effect.runPromise(Ref.get(order)) };
};

describe("determinism", () => {
  it("the same inputs twice give an identical reproHash, and issuedAt is not part of it", async () => {
    const first = await execute(baseRun(pipeline([])));
    const second = await execute({
      ...baseRun(pipeline([])),
      issuedAt: "2030-01-01T00:00:00.000Z",
    });

    expect(first.reproHash).toBe(second.reproHash);
    expect(first.reproHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("a different seed changes the hash", async () => {
    const first = await execute(baseRun(pipeline([]), 1));
    const second = await execute(baseRun(pipeline([]), 2));

    expect(first.reproHash).not.toBe(second.reproHash);
  });

  it("stages that finish in seed-varied order give the same report", async () => {
    const runs = await Promise.all([1, 2, 3, 4].map(completions));

    expect(new Set(runs.map((run) => run.order.join(","))).size).toBeGreaterThan(1);
    for (const run of runs) expect(run.report).toEqual(runs[0]?.report);
  });

  it("property: merged order is independent of completion order", async () => {
    const reference = await execute(baseRun(pipeline([])));
    const pauses = fc.array(fc.integer({ min: 0, max: 15 }), { minLength: 17, maxLength: 17 });

    await fc.assert(
      fc.asyncProperty(pauses, async (delays) => {
        const report = await execute(baseRun(pipeline(delays)));

        expect(Object.keys(report.results)).toEqual([...names]);
        expect(report.failures.map((failure) => failure.stage)).toEqual(
          reference.failures.map((failure) => failure.stage),
        );
        expect(report.reproHash).toBe(reference.reproHash);
      }),
      { numRuns: 40 },
    );
  });
});
