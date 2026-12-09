import { Effect, FileSystem } from "effect";
import { ConfigError } from "./registry.js";

/** Directories never listed, at any depth: dependencies, build output, tool state and coverage. */
const skipped: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  ".git",
  ".turbo",
  ".claude",
  "coverage",
  ".vitest",
]);

/** Code-unit order: the same on every machine and locale, unlike `localeCompare`. */
export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const config = (message: string) => new ConfigError({ message });

type Fs = FileSystem.FileSystem;

/** The files under one directory entry: none for a symbolic link (never followed) or a special file. */
const entryFiles = (
  root: string,
  entry: string,
): Effect.Effect<ReadonlyArray<string>, ConfigError, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = `${root}/${entry}`;
    const isLink = yield* fs.readLink(path).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (isLink) return [];
    const info = yield* fs
      .stat(path)
      .pipe(Effect.mapError((e) => config(`cannot read ${path}: ${e.message}`)));
    if (info.type === "File") return [entry];
    return info.type === "Directory" ? yield* listFiles(root, entry) : [];
  });

/**
 * Every file under `root` (root-relative posix paths, sorted), skipping `skipped` directories and
 * symbolic links (neither followed nor listed, so a broken link is ignored). A directory that
 * cannot be listed is a `ConfigError` naming it.
 */
export const listFiles = (
  root: string,
  rel = "",
): Effect.Effect<ReadonlyArray<string>, ConfigError, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const here = rel === "" ? root : `${root}/${rel}`;
    const names = yield* fs
      .readDirectory(here)
      .pipe(Effect.mapError((e) => config(`cannot list ${here}: ${e.message}`)));
    const nested = yield* Effect.forEach(
      [...names].filter((n) => !skipped.has(n)).sort(cmp),
      (name) => entryFiles(root, rel === "" ? name : `${rel}/${name}`),
    );
    return nested.flat();
  });
