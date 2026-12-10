import { Context, Data, Effect, Layer } from "effect";

/** The only external tools a stage may run. */
export const pinnedTools = ["tsc", "eslint", "depcruise", "vitest", "turbo", "git"] as const;

/** One allowlisted tool name, such as `"tsc"`. */
export type PinnedTool = (typeof pinnedTools)[number];

/** The only git subcommands a stage may run (read-only history and status queries). */
export const gitSubcommands = ["log", "show", "ls-files", "diff-tree", "status"] as const;

/** Config that stops a repo from running code through git (fsmonitor, hooks, external diff). */
export const gitHardeningArgs: ReadonlyArray<string> = [
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "diff.external=",
  "--no-pager",
];

/** True when `args` start with an allowlisted git subcommand. */
export const isGitSubcommandAllowed = (args: ReadonlyArray<string>): boolean =>
  gitSubcommands.some((sub) => sub === args[0]);

/** Hardening flags first, then the caller's args (subcommand first). */
export const hardenGitArgs = (args: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...gitHardeningArgs,
  ...args,
];

/** True when `name` is allowlisted; the live runner checks this at run time, whatever the types said. */
export const isPinnedTool = (name: string): name is PinnedTool =>
  pinnedTools.some((tool) => tool === name);

/** In `args`, this token is replaced by the per-run temp directory (needs `tempDir: true`). */
export const tempDirToken = "{tempDir}";

/** One tool run. The tool runs with no shell, a PATH-only environment and a timeout. */
export interface ToolRequest {
  readonly tool: PinnedTool;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  /** Create a fresh directory for this run, pass it where `args` hold `{tempDir}`, delete it afterwards. */
  readonly tempDir?: boolean;
  /** Overrides the default timeout (10 minutes). */
  readonly timeoutMs?: number;
}

/** What a tool printed and how it exited. A non-zero exit is a result, not an error. */
export interface ToolResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Why a tool could not give a result. */
export type ToolErrorKind =
  | "missing"
  | "timeout"
  | "overflow"
  | "temp-dir"
  | "unknown-tool"
  | "git-subcommand";

/** The tool could not run to completion: missing, timed out, printed too much or no temp dir. */
export class ToolError extends Data.TaggedError("ToolError")<{
  readonly tool: string;
  readonly kind: ToolErrorKind;
  readonly detail: string;
}> {}

export interface ToolRunnerShape {
  readonly run: (request: ToolRequest) => Effect.Effect<ToolResult, ToolError>;
}

/** Runs allowlisted external tools; stages use nothing else to spawn processes. */
export class ToolRunner extends Context.Service<ToolRunner, ToolRunnerShape>()(
  "trellis/ToolRunner",
) {}

/** Default timeout for one tool run. */
export const defaultTimeoutMs = 600_000;

/** Replaces `{tempDir}` in every argument. */
export const withTempDir = (args: ReadonlyArray<string>, dir: string): ReadonlyArray<string> =>
  args.map((arg) => arg.split(tempDirToken).join(dir));

/** Runs one tool through the `ToolRunner` in scope. */
export const runTool = (request: ToolRequest) =>
  Effect.gen(function* () {
    const runner = yield* ToolRunner;

    return yield* runner.run(request);
  });

/** What a scripted fake answers for one request. */
export type Scripted = ToolResult | ToolError;

/**
 * A fake runner for tests: `script` answers each request. `calls` lists the requests in order.
 * No process is spawned and no directory is made.
 */
export const scriptedToolRunner = (script: (request: ToolRequest) => Scripted) => {
  const calls: ToolRequest[] = [];

  const layer = Layer.succeed(ToolRunner, {
    run: (request) =>
      Effect.suspend(() => {
        calls.push(request);
        const answer = script(request);

        return answer instanceof ToolError ? Effect.fail(answer) : Effect.succeed(answer);
      }),
  });

  return { layer, calls };
};
