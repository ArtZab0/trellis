import { execFile } from "node:child_process";
import {
  type Diff,
  type DiffFile,
  DiffError,
  type DiffSourceShape,
  type DiffChange,
  type Revisions,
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

const showAt = (
  cwd: string,
  sha: string,
  path: string,
): Effect.Effect<Option.Option<string>, string> =>
  Effect.gen(function* () {
    const listed = yield* git(cwd, ["ls-tree", "-z", "--name-only", sha, "--", path]);

    if (!listed.split("\0").includes(path)) return Option.none<string>();

    return Option.some(yield* git(cwd, ["show", "--end-of-options", `${sha}:${path}`]));
  });

const fileOf = (
  cwd: string,
  revisions: Revisions,
  entry: { readonly change: DiffChange; readonly path: string },
): Effect.Effect<DiffFile, string> =>
  Effect.gen(function* () {
    const baseText =
      entry.change === "added" ? Option.none() : yield* showAt(cwd, revisions.base, entry.path);

    const headText =
      entry.change === "deleted" ? Option.none() : yield* showAt(cwd, revisions.head, entry.path);

    return { path: entry.path, change: entry.change, baseText, headText };
  });

const commitOf = (cwd: string, rev: string) =>
  git(cwd, ["rev-parse", "--verify", "--end-of-options", `${rev}^{commit}`]).pipe(
    Effect.map((out) => out.trim()),
  );

const resolve = (cwd: string, requested: Option.Option<string>): Effect.Effect<Revisions, string> =>
  Effect.gen(function* () {
    const base = Option.isSome(requested)
      ? yield* commitOf(cwd, requested.value)
      : (yield* git(cwd, ["merge-base", "HEAD", "origin/main"])).trim();

    return { base, head: yield* commitOf(cwd, "HEAD") };
  });

const failWith = (requested: Option.Option<string>) =>
  Effect.mapError(
    (detail: string) =>
      new DiffError({ base: Option.getOrElse(requested, () => "origin/main"), detail }),
  );

/** Reads the diff from `git` in `cwd`: `base` to HEAD, or the merge base with `origin/main` to HEAD. */
export const gitDiffSource = (cwd: string): DiffSourceShape => ({
  revisions: (requested) => resolve(cwd, requested).pipe(failWith(requested)),
  diff: (requested) =>
    Effect.gen(function* () {
      const revisions = yield* resolve(cwd, requested);

      const out = yield* git(cwd, [
        "diff",
        "--name-status",
        "-z",
        "--no-renames",
        revisions.base,
        revisions.head,
        "--",
      ]);

      const files: Diff = yield* Effect.all(
        parseNameStatus(out).map((entry) => fileOf(cwd, revisions, entry)),
        { concurrency: 8 },
      );

      return files;
    }).pipe(failWith(requested)),
});
