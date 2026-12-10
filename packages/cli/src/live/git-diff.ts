import { execFile } from "node:child_process";
import {
  type Diff,
  type DiffFile,
  DiffError,
  type DiffSourceShape,
  type DiffChange,
} from "@trellis/gate";
import { Effect, Option } from "effect";

const MAX_BUFFER = 64 * 1024 * 1024;

const git = (cwd: string, args: ReadonlyArray<string>): Effect.Effect<string, string> =>
  Effect.callback<string, string>((resume) => {
    execFile(
      "git",
      [...args],
      { cwd, timeout: 30_000, maxBuffer: MAX_BUFFER },
      (error, stdout, stderr) => {
        resume(
          error === null
            ? Effect.succeed(stdout)
            : Effect.fail(`git ${args.join(" ")}: ${stderr.trim() || error.message}`),
        );
      },
    );
  });

const changes = new Map<string, DiffChange>([
  ["A", "added"],
  ["D", "deleted"],
  ["M", "modified"],
  ["T", "modified"],
]);

const changeOf = (letter: string): Option.Option<DiffChange> =>
  Option.fromNullishOr(changes.get(letter));

/** Parses `git diff --name-status -z --no-renames` output into status/path pairs. */
export const parseNameStatus = (
  out: string,
): ReadonlyArray<{ readonly change: DiffChange; readonly path: string }> => {
  const tokens = out.split("\0");

  return tokens.flatMap((token, index) => {
    if (index % 2 !== 0) return [];

    const change = changeOf(token.slice(0, 1));
    const path = tokens[index + 1] ?? "";

    return Option.isSome(change) && path !== "" ? [{ change: change.value, path }] : [];
  });
};

const showAt = (cwd: string, ref: string, path: string) =>
  git(cwd, ["show", `${ref}:${path}`]).pipe(Effect.option);

const fileOf = (
  cwd: string,
  base: string,
  entry: { readonly change: DiffChange; readonly path: string },
): Effect.Effect<DiffFile> =>
  Effect.gen(function* () {
    const baseText =
      entry.change === "added" ? Option.none() : yield* showAt(cwd, base, entry.path);

    const headText =
      entry.change === "deleted" ? Option.none() : yield* showAt(cwd, "HEAD", entry.path);

    return { path: entry.path, change: entry.change, baseText, headText };
  });

/** Reads the diff from `git` in `cwd`: `base` to HEAD, or the merge base with `origin/main` to HEAD. */
export const gitDiffSource = (cwd: string): DiffSourceShape => ({
  diff: (requested) =>
    Effect.gen(function* () {
      const base = Option.isSome(requested)
        ? requested.value
        : (yield* git(cwd, ["merge-base", "HEAD", "origin/main"])).trim();

      const out = yield* git(cwd, ["diff", "--name-status", "-z", "--no-renames", base, "HEAD"]);

      const files: Diff = yield* Effect.all(
        parseNameStatus(out).map((entry) => fileOf(cwd, base, entry)),
        { concurrency: 8 },
      );

      return files;
    }).pipe(
      Effect.mapError(
        (detail) =>
          new DiffError({ base: Option.getOrElse(requested, () => "origin/main"), detail }),
      ),
    ),
});
