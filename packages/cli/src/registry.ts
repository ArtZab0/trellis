import type { Signer } from "@trellis/certificate";
import type { GateRun, Stage, ToolRunner } from "@trellis/gate";
import type { CodeHostShape } from "@trellis/github";
import type { OxlintPlugin } from "@trellis/rules";
import { Data, Effect, type FileSystem, type Layer, Result, Schema, SchemaIssue } from "effect";
import { type Flags, parseArgv } from "./args.js";

/** What a command reports: `ok: false` means a check failed (exit 1). */
export interface Report {
  readonly ok: boolean;
  readonly text: string;
  readonly json: Schema.Json;
}

/** The command line was wrong (exit 2). */
export class UsageError extends Data.TaggedError("UsageError")<{ readonly message: string }> {}

/** The project could not be read or written (exit 2). */
export class ConfigError extends Data.TaggedError("ConfigError")<{ readonly message: string }> {}

/** Where a command runs. */
export interface Context {
  readonly cwd: string;
  /**
   * Opens the code host for `--repo` (or the origin remote of `cwd`). Commands that talk to GitHub
   * call it; the bin builds the live one in `live/`, tests pass a `recordedFake` host.
   */
  readonly connect?: (repo: string | undefined) => Effect.Effect<CodeHostShape, ConfigError>;
  /**
   * The oxlint JS plugins the rule engine registers for `check` and `rules rebaseline`. The bin
   * passes the stack's vendored plugins from `live/`; with none, oxlint rules fail to configure.
   */
  readonly plugins?: ReadonlyArray<OxlintPlugin>;
  /** The gate pipeline and project facts for `gate`; the bin fills it from `live/`, tests pass fake stages. */
  readonly gate?: GateWiring;
}

/** What a gate run records about the project: its subject, input digests and issue time. */
export type GateFacts = Pick<GateRun, "subject" | "inputs" | "issuedAt">;

/** What `trellis gate` runs and where it learns about the project. */
export interface GateWiring {
  readonly stages: ReadonlyArray<Stage>;
  /** The `ToolRunner` the stages run their tools through: the live one, or a fake in tests. */
  readonly tools: Layer.Layer<ToolRunner>;
  readonly facts: Effect.Effect<GateFacts, ConfigError, FileSystem.FileSystem>;
  /** Signs certificates for `gate --certify`; absent means the certificate is written unsigned. */
  readonly signer?: Layer.Layer<Signer>;
}

/** Opens the code host of a command's context, or a config error when none is wired. */
export const connectHost = (
  context: Context,
  repo: string | undefined,
): Effect.Effect<CodeHostShape, ConfigError> =>
  context.connect?.(repo) ??
  Effect.fail(new ConfigError({ message: "This command needs a GitHub connection." }));

type Run = Effect.Effect<Report, UsageError | ConfigError, FileSystem.FileSystem>;

/** A registered command; its flags are checked against `args` before `run` sees them. */
export interface Command {
  readonly name: string;
  readonly summary: string;
  readonly run: (flags: Flags, context: Context) => Run;
}

/** Defines a command whose flags decode through `args`; unknown flags are a usage error. */
export const defineCommand = <A>(spec: {
  readonly name: string;
  readonly summary: string;
  readonly args: Schema.Codec<A, unknown>;
  readonly run: (args: A, context: Context) => Run;
}): Command => ({
  name: spec.name,
  summary: spec.summary,
  run: (flags, context) => {
    const decoded = Schema.decodeUnknownResult(spec.args, { onExcessProperty: "error" })(flags);

    if (Result.isSuccess(decoded)) return spec.run(decoded.success, context);
    const detail = SchemaIssue.makeFormatterDefault()(decoded.failure.issue);

    return Effect.fail(new UsageError({ message: `trellis ${spec.name}: ${detail}` }));
  },
});

/** The CLI's answer: what to print, where, and the exit code. */
export interface Output {
  readonly exitCode: 0 | 1 | 2;
  readonly stdout: string;
  readonly stderr: string;
}

const help = (commands: ReadonlyArray<Command>): string =>
  [
    "Usage: trellis <command> [--json] [flags]",
    "",
    ...commands.map((c) => `  ${c.name.padEnd(14)}${c.summary}`),
  ].join("\n");

const render = (report: Report, json: boolean): Output => ({
  exitCode: report.ok ? 0 : 1,
  stdout: `${json ? JSON.stringify(report.json) : report.text}\n`,
  stderr: "",
});

const failed = (error: UsageError | ConfigError, json: boolean): Output => ({
  exitCode: 2,
  stdout: json ? `${JSON.stringify({ error: error._tag, message: error.message })}\n` : "",
  stderr: json ? "" : `${error.message}\n`,
});

const findCommand = (
  commands: ReadonlyArray<Command>,
  words: ReadonlyArray<string>,
): Command | undefined =>
  commands.find((c) => {
    const name = c.name.split(" ");

    return name.every((w, i) => words[i] === w);
  });

const unknownMessage = (
  commands: ReadonlyArray<Command>,
  command: string | undefined,
  positionals: ReadonlyArray<string>,
): string => {
  if (command === undefined) return help(commands);
  const near = commands.filter((c) => c.name.split(" ")[0] === command && c.name.includes(" "));

  if (near.length === 0) return `Unknown command "${command}".\n\n${help(commands)}`;
  const typed = [command, ...positionals.slice(0, 1)].join(" ");
  const kind = positionals.length === 0 ? "Incomplete" : "Unknown";

  return `${kind} command "${typed}". Did you mean:\n${near.map((c) => `  trellis ${c.name}`).join("\n")}\n\n${help(commands)}`;
};

/** Runs one command line. Exit codes: 0 ok, 1 a check failed, 2 usage or config error. */
export const runCli = (
  commands: ReadonlyArray<Command>,
  argv: ReadonlyArray<string>,
  context: Context,
): Effect.Effect<Output, never, FileSystem.FileSystem> => {
  const { command, positionals, flags } = parseArgv(argv);
  const { json = false, ...rest } = flags;
  const asJson = json === true;
  const found = findCommand(commands, [command ?? "", ...positionals]);

  if (found === undefined) {
    return Effect.succeed(
      failed(new UsageError({ message: unknownMessage(commands, command, positionals) }), asJson),
    );
  }

  return found.run(rest, context).pipe(
    Effect.map((report) => render(report, asJson)),
    Effect.catch((error) => Effect.succeed(failed(error, asJson))),
  );
};
