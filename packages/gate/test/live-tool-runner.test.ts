import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { runTool, type ToolRunner } from "../src/index.js";
import { liveToolRunner } from "../src/live/tool-runner.js";

const live = <A, E>(effect: Effect.Effect<A, E, ToolRunner>) =>
  Effect.runPromise(effect.pipe(Effect.provide(liveToolRunner)));

const cwd = process.cwd();

describe("live ToolRunner", () => {
  it("runs an allowlisted tool without a shell", async () => {
    const result = await live(runTool({ tool: "tsc", args: ["--version"], cwd }));

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatch(/^Version \d+\.\d+/);
  });

  it("returns a non-zero exit as a result", async () => {
    const result = await live(runTool({ tool: "tsc", args: ["--noSuchFlag"], cwd }));

    expect(result.exitCode).not.toBe(0);
  });

  it("kills a tool past its timeout with a typed ToolError", async () => {
    const error = await live(
      Effect.flip(runTool({ tool: "tsc", args: ["--watch"], cwd, timeoutMs: 1 })),
    );

    expect(error.kind).toBe("timeout");
  });

  it("creates a temp dir, passes it as {tempDir}, and removes it afterwards", async () => {
    const result = await live(
      runTool({
        tool: "tsc",
        args: ["--showConfig", "-p", "tsconfig.json", "--outDir", "{tempDir}"],
        cwd,
        tempDir: true,
      }),
    );

    const match = /"outDir": "([^"]+)"/.exec(result.stdout);
    const dir = resolve(cwd, match?.[1] ?? "");

    expect(dir.startsWith(resolve(tmpdir()))).toBe(true);
    expect(dir).toContain("trellis-gate-");
    expect(existsSync(dir)).toBe(false);
  });
});
