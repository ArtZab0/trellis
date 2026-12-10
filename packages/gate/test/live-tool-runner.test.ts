import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Effect, Fiber } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runTool, type ToolRequest, type ToolRunner } from "../src/index.js";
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

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
};

const until = async (done: () => boolean, ms = 5000): Promise<boolean> => {
  const stop = Date.now() + ms;

  while (!done() && Date.now() < stop) await new Promise((wake) => setTimeout(wake, 25));

  return done();
};

/** A fake `tsc` first on PATH: it starts a sleeping grandchild, records its pid and the last argument, and waits. */
describe("live ToolRunner process tree", () => {
  const originalPath = process.env["PATH"] ?? "";
  let sandbox = "";

  beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "gate-fake-"));
    writeFileSync(
      join(sandbox, "tsc"),
      '#!/bin/sh\nsleep 300 &\necho $! > grandchild.pid\nfor last; do :; done\necho "$last" > lastarg\nwait\n',
    );
    chmodSync(join(sandbox, "tsc"), 0o755);
    process.env["PATH"] = `${sandbox}:${originalPath}`;
  });

  afterEach(() => {
    process.env["PATH"] = originalPath;
    rmSync(sandbox, { recursive: true, force: true });
  });

  const grandchild = async (): Promise<number> => {
    await until(() => existsSync(join(sandbox, "lastarg")));

    return Number(readFileSync(join(sandbox, "grandchild.pid"), "utf8").trim());
  };

  it("kills a grandchild on timeout and returns promptly", async () => {
    const started = Date.now();

    const error = await live(
      Effect.flip(runTool({ tool: "tsc", args: ["x"], cwd: sandbox, timeoutMs: 700 })),
    );

    const pid = await grandchild();

    expect(error.kind).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(5000);
    expect(await until(() => !alive(pid))).toBe(true);
  }, 20_000);

  it("kills the tree and removes the temp dir when the fiber is interrupted", async () => {
    const fiber = Effect.runFork(
      runTool({ tool: "tsc", args: ["{tempDir}"], cwd: sandbox, tempDir: true }).pipe(
        Effect.provide(liveToolRunner),
      ),
    );

    const pid = await grandchild();
    const dir = readFileSync(join(sandbox, "lastarg"), "utf8").trim();

    expect(dir).toContain("trellis-gate-");
    expect(existsSync(dir)).toBe(true);

    await Effect.runPromise(Fiber.interrupt(fiber));

    expect(alive(pid) ? await until(() => !alive(pid)) : true).toBe(true);
    expect(existsSync(dir)).toBe(false);
  }, 20_000);

  it("rejects git subcommands outside the allowlist with a typed error", async () => {
    for (const sub of ["config", "checkout", "fetch", "-c"]) {
      const error = await live(
        Effect.flip(runTool({ tool: "git", args: [sub, "x"], cwd: sandbox })),
      );

      expect(error.kind).toBe("git-subcommand");
    }
  });

  it("refuses a tool outside the allowlist at run time", async () => {
    const request: ToolRequest = Object.assign(
      { tool: "tsc", args: ["-rf", "x"], cwd: sandbox } satisfies ToolRequest,
      { tool: "rm" },
    );
    const error = await live(Effect.flip(runTool(request)));

    expect(error.kind).toBe("unknown-tool");
    expect(error.tool).toBe("rm");
  });
});
