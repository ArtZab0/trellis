import { Effect, Option } from "effect";
import { describe, expect, it } from "vitest";
import { buildStage } from "../src/index.js";
import { runStage } from "../src/run-stage.js";
import { expectNoAbsolutePaths, fixtureRoot, liveLayer, runLive } from "./live-helpers.js";
import { snapshotTree } from "./stage-helpers.js";

const run = (dir: string) =>
  Effect.runPromise(runStage(buildStage(dir), 0).pipe(Effect.provide(liveLayer)));

describe("build stage on fixtures (live tsc)", () => {
  it("passes the pass fixture and leaves its tree byte-identical", async () => {
    const dir = fixtureRoot("build-stage/pass");
    const before = snapshotTree(dir);
    const outcome = await run(dir);

    expect(outcome.result).toEqual({ verdict: "pass", summary: { packages: 1 } });
    expect(snapshotTree(dir)).toBe(before);
  }, 120_000);

  it("fails the fail fixture with a repo-relative finding and leaves its tree byte-identical", async () => {
    const dir = fixtureRoot("build-stage/fail");
    const before = snapshotTree(dir);
    const outcome = await run(dir);
    const failure = Option.getOrUndefined(outcome.failure);

    expect(outcome.result.verdict).toBe("fail");
    expect(failure?.findings).toEqual([
      {
        message: "Type 'string' is not assignable to type 'number'.",
        file: "src/index.ts",
        line: 1,
        rule: "TS2322",
      },
    ]);
    expect(JSON.stringify(failure)).not.toContain(dir);
    expect(snapshotTree(dir)).toBe(before);
  }, 120_000);

  it("gives the same reproHash twice, and findings with no absolute path, ANSI code or duration", async () => {
    const pass = fixtureRoot("build-stage/pass");
    const fail = fixtureRoot("build-stage/fail");

    // Independent live runs, started together.
    const [first, second, bad, badAgain] = await Promise.all([
      runLive(buildStage(pass)),
      runLive(buildStage(pass)),
      runLive(buildStage(fail)),
      runLive(buildStage(fail)),
    ]);

    const text = JSON.stringify(bad.failures);

    expect(second.reproHash).toBe(first.reproHash);
    expect(badAgain.reproHash).toBe(bad.reproHash);
    expect(text).not.toContain(fixtureRoot("build-stage"));
    expectNoAbsolutePaths(text);
    expect(text).not.toContain(String.fromCharCode(27));
    expect(text).not.toMatch(/\d\s?ms\b/);
  }, 120_000);
});
