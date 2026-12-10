import { stackTsOxlintPlugins } from "@trellis/stack-ts/live/plugins";
import { Effect, FileSystem, Layer } from "effect";
import { describe, expect, it } from "vitest";
import { runGate, scriptedToolRunner, stackRulesStage } from "../src/index.js";
import { baseRun } from "./helpers.js";
import { expectNoAbsolutePaths, fixtureRoot, runLive } from "./live-helpers.js";

const stage = (name: "pass" | "fail") =>
  stackRulesStage({ root: fixtureRoot(`stack-rules/${name}`), plugins: stackTsOxlintPlugins });

describe("stack-rules stage on fixtures (live rules)", () => {
  it("passes the pass fixture, identically twice", async () => {
    const first = await runLive(stage("pass"));
    const second = await runLive(stage("pass"));

    expect(first.failures).toEqual([]);
    expect(second.reproHash).toBe(first.reproHash);
  }, 120_000);

  it("fails the fail fixture with the no-any violation, repo-relative", async () => {
    const report = await runLive(stage("fail"));
    const failure = report.failures[0];

    expect(report.results["stack-rules"].verdict).toBe("fail");
    expect(failure?.findings).toHaveLength(1);
    expect(failure?.findings[0]).toMatchObject({ file: "src/index.ts", line: 1, rule: "no-any" });
    expect(JSON.stringify(report.failures)).not.toContain(fixtureRoot("stack-rules"));
    expectNoAbsolutePaths(JSON.stringify(report.failures));
  }, 120_000);
});

describe("stack-rules stage errors", () => {
  it("a project without a config is a config-error finding, not a crash", async () => {
    const layer = Layer.mergeAll(
      Layer.succeed(FileSystem.FileSystem, FileSystem.makeNoop({})),
      scriptedToolRunner(() => ({ exitCode: 0, stdout: "", stderr: "" })).layer,
    );

    const missing = stackRulesStage({ root: "/nowhere", plugins: [] });
    const report = await Effect.runPromise(runGate(baseRun([missing])).pipe(Effect.provide(layer)));

    expect(report.results["stack-rules"].verdict).toBe("fail");
    expect(report.failures[0]?.findings[0]?.rule).toBe("config-error");
  });
});
