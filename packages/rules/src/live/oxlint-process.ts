import { execFile } from "node:child_process";
import { Effect, Predicate } from "effect";
import { EngineError } from "../types.js";

const ID = "oxlint";
export const MAX_BUFFER = 256 * 1024 * 1024;
export const MESSAGE_CAP = 300;

export const failure = (message: string) => new EngineError({ engine: ID, message });

export const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

export interface Exec {
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Runs the binary with no shell. oxlint exits 1 when it reports findings, so a non-zero exit is
 * fine as long as it printed a JSON document; the caller decides. A binary that cannot start
 * (`ENOENT`, `EACCES`), a timeout and an output overflow are failures.
 */
export const exec = (binary: string, args: ReadonlyArray<string>, cwd: string, timeoutMs: number) =>
  Effect.callback<Exec, EngineError>((resume) => {
    execFile(
      binary,
      [...args],
      {
        cwd,
        maxBuffer: MAX_BUFFER,
        timeout: timeoutMs,
        env: { PATH: process.env["PATH"] ?? "" },
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const e: { code?: unknown; killed?: boolean } = error ?? {};

        if (e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
          resume(
            Effect.fail(failure("oxlint printed more than 256 MiB; lint fewer files at once")),
          );
        } else if (e.killed === true) {
          resume(Effect.fail(failure(`oxlint timed out after ${String(timeoutMs)} ms`)));
        } else if (Predicate.isString(e.code)) {
          resume(Effect.fail(failure(`cannot run ${binary}: ${describeCause(error)}`)));
        } else {
          resume(Effect.succeed({ stdout, stderr }));
        }
      },
    );
  });

/** Caps a message at 300 chars and hides absolute paths: inside `root` made relative, others dropped. */
export const sanitize = (text: string, root: string): string =>
  text
    .replace(/(?<![\w.-])\/(?:[^\s:'"`()]+\/?)+/g, (path) =>
      path.startsWith(`${root}/`) ? path.slice(root.length + 1) : "<path>",
    )
    .slice(0, MESSAGE_CAP);
