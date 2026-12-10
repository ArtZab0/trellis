import { join } from "node:path";
import { Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vitest";
import { unitStage } from "../src/index.js";
import { liveToolRunner } from "../src/live/tool-runner.js";
import { runStage } from "../src/run-stage.js";
import { expectNoAbsolutePaths } from "./live-helpers.js";
import { diskFileSystem, snapshotTree } from "./stage-helpers.js";

const fixture = (kind: "pass" | "fail") => join(import.meta.dirname, "fixtures", "unit", kind);

const live = Layer.mergeAll(diskFileSystem, liveToolRunner);

const run = (dir: string) =>
  Effect.runPromise(runStage(unitStage(dir), 0).pipe(Effect.provide(live)));

describe("unit stage on fixtures (live vitest)", () => {
  it("passes the pass fixture and leaves its tree unchanged", async () => {
    const dir = fixture("pass");
    const before = snapshotTree(dir);
    const outcome = await run(dir);

    expect(outcome.result).toEqual({
      verdict: "pass",
      summary: {
        tests: 1,
        files: 1,
        "origin.implementer.count": 1,
        "origin.implementer.passed": 1,
      },
    });
    expect(snapshotTree(dir)).toBe(before);
  }, 120_000);

  it("fails the fail fixture with clean, repo-relative findings, and leaves its tree unchanged", async () => {
    const dir = fixture("fail");
    const before = snapshotTree(dir);
    const outcome = await run(dir);
    const failure = Option.getOrUndefined(outcome.failure);

    expect(outcome.result.verdict).toBe("fail");
    expect(failure?.findings).toEqual([
      {
        message: "adds two numbers: AssertionError: expected 3 to be 4 // Object.is equality",
        file: "checks/add.check.js",
        line: 5,
        rule: "test-failed",
      },
    ]);
    expect(JSON.stringify(failure)).not.toMatch(/\u001b|\d+(\.\d+)?\s?ms/);
    expectNoAbsolutePaths(JSON.stringify(failure));
    expect(snapshotTree(dir)).toBe(before);
  }, 120_000);

  it("gives the same outcome on a second run", async () => {
    const dir = fixture("fail");

    expect(await run(dir)).toEqual(await run(dir));
  }, 120_000);
});
