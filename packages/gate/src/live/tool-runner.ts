import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer } from "effect";
import {
  defaultTimeoutMs,
  hardenGitArgs,
  isGitSubcommandAllowed,
  isPinnedTool,
  type PinnedTool,
  ToolError,
  type ToolErrorKind,
  type ToolRequest,
  type ToolResult,
  ToolRunner,
  withTempDir,
} from "../tool-runner.js";

const MAX_BUFFER = 256 * 1024 * 1024;

const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const killGroup = (pid: number | undefined): void => {
  if (pid === undefined) return;

  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    return;
  }
};

const exitOf = (child: ChildProcess): Promise<void> =>
  new Promise<void>((done) => {
    child.once("exit", () => {
      done();
    });
    child.once("error", () => {
      done();
    });
  });

interface Watch {
  settled: boolean;
  size: number;
  timer: NodeJS.Timeout | undefined;
}

type Answer = Effect.Effect<ToolResult, ToolError>;

const wire = (
  child: ChildProcess,
  tool: PinnedTool,
  state: Watch,
  settle: (answer: Answer) => void,
) => {
  const out: Buffer[] = [];
  const err: Buffer[] = [];

  const fail = (kind: ToolErrorKind, detail: string) => {
    settle(Effect.fail(new ToolError({ tool, kind, detail })));
  };

  const collect = (into: Buffer[]) => (chunk: Buffer) => {
    state.size += chunk.length;
    into.push(chunk);

    if (state.size > MAX_BUFFER) fail("overflow", `${tool} printed more than 256 MiB`);
  };

  child.stdout?.on("data", collect(out));
  child.stderr?.on("data", collect(err));
  child.once("error", (error) => {
    fail("missing", `cannot run ${tool}: ${describeCause(error)}`);
  });
  child.once("close", (code) => {
    settle(
      Effect.succeed({
        exitCode: code ?? 1,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      }),
    );
  });

  return fail;
};

const exec = (tool: PinnedTool, args: ReadonlyArray<string>, request: ToolRequest) =>
  Effect.callback<ToolResult, ToolError>((resume) => {
    const timeoutMs = request.timeoutMs ?? defaultTimeoutMs;

    const child = spawn(tool, [...args], {
      cwd: request.cwd,
      env: { PATH: process.env["PATH"] ?? "" },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    const exited = exitOf(child);
    const state: Watch = { settled: false, size: 0, timer: undefined };

    const settle = (answer: Answer) => {
      if (state.settled) return;

      state.settled = true;
      clearTimeout(state.timer);
      killGroup(child.pid);
      void exited.then(() => {
        resume(answer);
      });
    };

    const fail = wire(child, tool, state, settle);

    state.timer = setTimeout(() => {
      fail("timeout", `${tool} timed out after ${String(timeoutMs)} ms`);
    }, timeoutMs);

    return Effect.promise(() => {
      state.settled = true;
      clearTimeout(state.timer);
      killGroup(child.pid);

      return exited;
    });
  });

const makeDir = (tool: PinnedTool) =>
  Effect.tryPromise({
    try: () => mkdtemp(join(tmpdir(), "trellis-gate-")),
    catch: (cause) => new ToolError({ tool, kind: "temp-dir", detail: describeCause(cause) }),
  });

const removeDir = (dir: string) =>
  Effect.promise(() => rm(dir, { recursive: true, force: true }).catch(() => undefined));

const run = (request: ToolRequest): Answer => {
  if (!isPinnedTool(request.tool)) {
    return Effect.fail(
      new ToolError({
        tool: String(request.tool),
        kind: "unknown-tool",
        detail: `${String(request.tool)} is not an allowlisted tool`,
      }),
    );
  }

  if (request.tool === "git" && !isGitSubcommandAllowed(request.args)) {
    return Effect.fail(
      new ToolError({
        tool: "git",
        kind: "git-subcommand",
        detail: `git ${request.args[0] ?? ""} is not an allowlisted subcommand`,
      }),
    );
  }

  const hardened =
    request.tool === "git" ? { ...request, args: hardenGitArgs(request.args) } : request;

  return hardened.tempDir === true
    ? Effect.acquireUseRelease(
        makeDir(request.tool),
        (dir) => exec(request.tool, withTempDir(hardened.args, dir), hardened),
        removeDir,
      )
    : exec(request.tool, hardened.args, hardened);
};

/**
 * The live runner: `spawn` in its own process group, no shell, PATH-only env, timeout, 256 MiB
 * buffer, per-run temp dir. A timeout, an overflow or an interruption kills the whole process
 * tree (SIGKILL to the group) and the temp dir is removed only after the child is dead.
 */
export const liveToolRunner = Layer.succeed(ToolRunner, { run });
