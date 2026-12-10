import { Effect } from "effect";
import { runTool, type ToolError, type ToolRunner } from "../tool-runner.js";

const constitutionPrefix = ".trellis/constitution";

const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.map(runTool({ tool: "git", args, cwd }), (result) =>
    result.exitCode === 0 ? result.stdout.trim() : "",
  );

const isConstitutionPath = (path: string): boolean => path.startsWith(constitutionPrefix);

const isTestPath = (path: string): boolean => /\.test\.tsx?$/.test(path);

/** Whether any listed path lies in the constitution. */
export const touchesConstitution = (paths: ReadonlyArray<string>): boolean =>
  paths.some(isConstitutionPath);

/**
 * A constitution commit: touches `.trellis/constitution*` and changes nothing else but test files.
 * A mixed commit with other source changes does not qualify.
 */
export const isConstitutionCommit = (paths: ReadonlyArray<string>): boolean => {
  const listed = paths.filter((path) => path !== "");

  return (
    touchesConstitution(listed) &&
    listed.every((path) => isConstitutionPath(path) || isTestPath(path))
  );
};

/**
 * Reads git history for `path`: true when its last change is in a constitution commit (see
 * `isConstitutionCommit`) and the file is clean in the working tree. Merge commits list paths
 * against their first parent. No history, a dirty file or a failing git is false.
 */
export const lastChangeInConstitutionPr = (
  cwd: string,
  path: string,
): Effect.Effect<boolean, ToolError, ToolRunner> =>
  Effect.gen(function* () {
    const dirty = yield* git(cwd, ["status", "--porcelain", "--", path]);

    if (dirty !== "") return false;

    const sha = yield* git(cwd, ["log", "-1", "--format=%H", "--", path]);

    if (sha === "") return false;

    const changed = yield* git(cwd, [
      "diff-tree",
      "-m",
      "--first-parent",
      "--root",
      "--no-commit-id",
      "--name-only",
      "--no-textconv",
      "--no-ext-diff",
      "-r",
      sha,
    ]);

    return isConstitutionCommit(changed.split("\n"));
  });
