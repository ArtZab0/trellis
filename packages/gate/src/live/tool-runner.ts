import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, Predicate } from "effect";
import {
  defaultTimeoutMs,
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

const exec = (tool: PinnedTool, args: ReadonlyArray<string>, request: ToolRequest) =>
  Effect.callback<ToolResult, ToolError>((resume) => {
    const timeoutMs = request.timeoutMs ?? defaultTimeoutMs;

    const fail = (kind: ToolErrorKind, detail: string) => {
      resume(Effect.fail(new ToolError({ tool, kind, detail })));
    };

    execFile(
      tool,
      [...args],
      {
        cwd: request.cwd,
        maxBuffer: MAX_BUFFER,
        timeout: timeoutMs,
        env: { PATH: process.env["PATH"] ?? "" },
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const e: { code?: unknown; killed?: boolean } = error ?? {};

        if (e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
          fail("overflow", `${tool} printed more than 256 MiB`);
        } else if (e.killed === true) {
          fail("timeout", `${tool} timed out after ${String(timeoutMs)} ms`);
        } else if (Predicate.isString(e.code)) {
          fail("missing", `cannot run ${tool}: ${describeCause(error)}`);
        } else {
          const exitCode = Predicate.isNumber(e.code) ? e.code : error === null ? 0 : 1;

          resume(Effect.succeed({ exitCode, stdout, stderr }));
        }
      },
    );
  });

const makeDir = (tool: PinnedTool) =>
  Effect.tryPromise({
    try: () => mkdtemp(join(tmpdir(), "trellis-gate-")),
    catch: (cause) => new ToolError({ tool, kind: "temp-dir", detail: describeCause(cause) }),
  });

const removeDir = (dir: string) =>
  Effect.promise(() => rm(dir, { recursive: true, force: true }).catch(() => undefined));

const run = (request: ToolRequest): Effect.Effect<ToolResult, ToolError> =>
  request.tempDir === true
    ? Effect.acquireUseRelease(
        makeDir(request.tool),
        (dir) => exec(request.tool, withTempDir(request.args, dir), request),
        removeDir,
      )
    : exec(request.tool, request.args, request);

/** The live runner: `execFile`, no shell, PATH-only env, timeout, 256 MiB buffer, per-run temp dir. */
export const liveToolRunner = Layer.succeed(ToolRunner, { run });
