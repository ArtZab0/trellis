import { loadProject } from "@trellis/core";
import type { CodeHostShape } from "@trellis/github";
import { Effect, type FileSystem } from "effect";
import { ConfigError, type Context, connectHost } from "./registry.js";

type Opened = Effect.Success<ReturnType<typeof loadProject>>;

/** Loads the project at `context.cwd`, then opens its code host; any failure is a config error. */
export const openProject = (
  context: Context,
  repo: string | undefined,
): Effect.Effect<
  { readonly project: Opened; readonly host: CodeHostShape },
  ConfigError,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const project = yield* loadProject(context.cwd).pipe(
      Effect.mapError(
        (failed) =>
          new ConfigError({
            message: failed.errors
              .map((e) => `${e.file}:${String(e.line)}: ${e.message}. ${e.fix}`)
              .join("\n"),
          }),
      ),
    );

    const host = yield* connectHost(context, repo);

    return { project, host };
  });
