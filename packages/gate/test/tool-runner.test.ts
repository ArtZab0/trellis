import { Effect, FileSystem, Layer } from "effect";
import { describe, expect, it } from "vitest";
import {
  runGate,
  runTool,
  scriptedToolRunner,
  type Stage,
  ToolError,
  type ToolRequest,
} from "../src/index.js";
import { baseRun } from "./helpers.js";

const request: ToolRequest = { tool: "tsc", args: ["--version"], cwd: "/repo" };

const toolStage: Stage = {
  name: "static",
  inputs: () => Effect.succeed([]),
  run: () =>
    Effect.map(runTool({ tool: "tsc", args: [], cwd: "/repo" }), (result) =>
      result.exitCode === 0
        ? { verdict: "pass", summary: {} }
        : {
            verdict: "fail",
            summary: {},
            what: "tool failed",
            findings: [{ message: result.stderr }],
            repro: { inputs: {} },
          },
    ),
};

const runWith = async (script: Parameters<typeof scriptedToolRunner>[0]) => {
  const fake = scriptedToolRunner(script);
  const layer = Layer.mergeAll(
    Layer.succeed(FileSystem.FileSystem, FileSystem.makeNoop({})),
    fake.layer,
  );
  const report = await Effect.runPromise(runGate(baseRun([toolStage])).pipe(Effect.provide(layer)));

  return { report, calls: fake.calls };
};

describe("ToolRunner fake", () => {
  it("answers scripted results and records each request in order", async () => {
    const fake = scriptedToolRunner((r) => ({
      exitCode: 3,
      stdout: r.args.join(" "),
      stderr: "e",
    }));
    const result = await Effect.runPromise(runTool(request).pipe(Effect.provide(fake.layer)));

    expect(result).toEqual({ exitCode: 3, stdout: "--version", stderr: "e" });
    expect(fake.calls).toEqual([request]);
  });

  it("fails with the scripted ToolError", async () => {
    const error = new ToolError({ tool: "tsc", kind: "missing", detail: "no tsc" });
    const fake = scriptedToolRunner(() => error);
    const result = await Effect.runPromise(
      Effect.flip(runTool(request)).pipe(Effect.provide(fake.layer)),
    );

    expect(result).toBe(error);
  });
});

describe("ToolError in a stage", () => {
  it.each(["missing", "timeout"] as const)(
    "a %s tool is a failed stage with rule tool-error",
    async (kind) => {
      const { report } = await runWith(
        () => new ToolError({ tool: "tsc", kind, detail: `tsc ${kind}` }),
      );

      expect(report.results.static.verdict).toBe("fail");
      expect(report.failures).toHaveLength(1);
      expect(report.failures[0]?.stage).toBe("static");
      expect(report.failures[0]?.findings[0]?.rule).toBe("tool-error");
      expect(report.failures[0]?.what).toContain(kind);
    },
  );

  it("a non-zero exit is a result the stage decides on, not a tool error", async () => {
    const { report, calls } = await runWith(() => ({ exitCode: 2, stdout: "", stderr: "boom" }));

    expect(report.results.static.verdict).toBe("fail");
    expect(report.failures[0]?.findings[0]?.rule).toBeUndefined();
    expect(calls).toHaveLength(1);
  });
});
