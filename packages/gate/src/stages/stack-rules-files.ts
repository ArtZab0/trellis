import { Effect, FileSystem } from "effect";
import { minimatch } from "minimatch";
import { cmp } from "./findings.js";

const skipped: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  ".git",
  ".turbo",
  ".claude",
  "coverage",
  ".vitest",
]);

type Fs = FileSystem.FileSystem;

/** True when `file` matches an exclude glob (leading `./` ignored, dotfiles included). */
export const isExcluded = (globs: ReadonlyArray<string>, file: string): boolean =>
  globs.some((glob) => minimatch(file, glob.replace(/^(?:\.\/)+/, ""), { dot: true }));

const entryFiles = (
  root: string,
  entry: string,
): Effect.Effect<ReadonlyArray<string>, { readonly message: string }, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = `${root}/${entry}`;

    const isLink = yield* fs.readLink(path).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );

    if (isLink) return [];

    const info = yield* fs.stat(path).pipe(Effect.mapError((e) => ({ message: e.message })));

    if (info.type === "File") return [entry];

    return info.type === "Directory" ? yield* listFiles(root, entry) : [];
  });

/**
 * Every file under `root` (root-relative posix paths, sorted), skipping `skipped` directories and
 * symbolic links. A directory that cannot be listed fails with a message naming it.
 */
export const listFiles = (
  root: string,
  rel = "",
): Effect.Effect<ReadonlyArray<string>, { readonly message: string }, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const here = rel === "" ? root : `${root}/${rel}`;

    const names = yield* fs
      .readDirectory(here)
      .pipe(Effect.mapError((e) => ({ message: `cannot list ${here}: ${e.message}` })));

    const nested = yield* Effect.forEach(
      [...names].filter((n) => !skipped.has(n)).sort(cmp),
      (name) => entryFiles(root, rel === "" ? name : `${rel}/${name}`),
    );

    return nested.flat();
  });
