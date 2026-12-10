import { Effect } from "effect";
import { runTool, type ToolError } from "../tool-runner.js";

const constitutionPrefix = ".trellis/constitution";

const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.map(runTool({ tool: "git", args, cwd }), (result) =>
    result.exitCode === 0 ? result.stdout.trim() : "",
  );

/** Whether any listed path lies in the constitution. */
export const touchesConstitution = (paths: ReadonlyArray<string>): boolean =>
  paths.some((path) => path.startsWith(constitutionPrefix));

/**
 * Reads git history for `path`: true when its last change is in a commit that also touches
 * `.trellis/constitution*` (a constitution-PR commit). A path with no history, or a failing git, is false.
 */
export const lastChangeInConstitutionPr = (
  cwd: string,
  path: string,
): Effect.Effect<boolean, ToolError, import("../tool-runner.js").ToolRunner> =>
  Effect.gen(function* () {
    const sha = yield* git(cwd, ["log", "-1", "--format=%H", "--", path]);

    if (sha === "") return false;

    const changed = yield* git(cwd, ["show", "--name-only", "--format=", sha]);

    return touchesConstitution(changed.split("\n"));
  });
