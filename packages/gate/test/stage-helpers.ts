import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { Brand, Effect, FileSystem, Layer, Option, PlatformError } from "effect";
import type { Stage } from "../src/index.js";
import { scriptedToolRunner } from "../src/index.js";
import { runStage } from "../src/run-stage.js";

const notFound = (method: string, path: string) =>
  PlatformError.systemError({
    _tag: "NotFound",
    module: "FileSystem",
    method,
    pathOrDescriptor: path,
  });

const byteSize = Brand.nominal<FileSystem.File.Info["size"]>();

/** Minimal `stat` result of the given type. */
export const fileInfo = (type: "File" | "Directory"): FileSystem.File.Info => ({
  type,
  mtime: Option.none(),
  atime: Option.none(),
  birthtime: Option.none(),
  dev: 0n,
  ino: Option.none(),
  mode: 0,
  nlink: Option.none(),
  uid: Option.none(),
  gid: Option.none(),
  rdev: Option.none(),
  size: byteSize(0n),
  blksize: Option.none(),
  blocks: Option.none(),
});

const denial = (method: string, path: string) =>
  PlatformError.systemError({
    _tag: "PermissionDenied",
    module: "FileSystem",
    method,
    pathOrDescriptor: path,
  });

/** A read-only fake file system holding only `files` (path to text); directories are derived from the paths. */
export const memoryFileSystem = (
  files: Readonly<Record<string, string>>,
  denied: ReadonlyArray<string> = [],
) =>
  Layer.succeed(
    FileSystem.FileSystem,
    FileSystem.makeNoop({
      readFileString: (path) => {
        const text = files[path];

        if (denied.includes(path)) return Effect.fail(denial("readFileString", path));

        return text === undefined
          ? Effect.fail(notFound("readFileString", path))
          : Effect.succeed(text);
      },
      realPath: (path) => Effect.succeed(path),
      readLink: (path) => Effect.fail(notFound("readLink", path)),
      stat: (path) => {
        if (files[path] !== undefined) return Effect.succeed(fileInfo("File"));

        return Object.keys(files).some((file) => file.startsWith(`${path}/`))
          ? Effect.succeed(fileInfo("Directory"))
          : Effect.fail(notFound("stat", path));
      },
      readDirectory: (path) => {
        if (denied.includes(path)) return Effect.fail(denial("readDirectory", path));

        const prefix = `${path}/`;
        const names = Object.keys(files)
          .filter((file) => file.startsWith(prefix))
          .map((file) => file.slice(prefix.length).split("/")[0] ?? "");

        return names.length === 0
          ? Effect.fail(notFound("readDirectory", path))
          : Effect.succeed([...new Set(names)]);
      },
    }),
  );

/** The real disk, read-only, behind the FileSystem service (for live fixture tests). */
export const diskFileSystem = Layer.succeed(
  FileSystem.FileSystem,
  FileSystem.makeNoop({
    readFileString: (path) =>
      existsSync(path)
        ? Effect.succeed(readFileSync(path, "utf8"))
        : Effect.fail(notFound("readFileString", path)),
    readDirectory: (path) =>
      existsSync(path)
        ? Effect.succeed(readdirSync(path, { encoding: "utf8" }))
        : Effect.fail(notFound("readDirectory", path)),
    realPath: (path) =>
      existsSync(path)
        ? Effect.succeed(realpathSync(path))
        : Effect.fail(notFound("realPath", path)),
    stat: (path) =>
      existsSync(path)
        ? Effect.succeed(fileInfo(statSync(path).isDirectory() ? "Directory" : "File"))
        : Effect.fail(notFound("stat", path)),
  }),
);

/** Every file under `dir` with its text, as one string: equal before and after means the tree was not written. */
export const snapshotTree = (dir: string): string =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted()
    .map((path) => `${path}\n${statSync(path).isFile() ? readFileSync(path, "utf8") : "(dir)"}`)
    .join("\n--\n");

/** Runs one stage against fake files and a scripted tool runner; returns the outcome and the requests. */
export const runWithFakes = async (
  stage: Stage,
  files: Readonly<Record<string, string>>,
  script: Parameters<typeof scriptedToolRunner>[0],
) => {
  const fake = scriptedToolRunner(script);
  const layer = Layer.mergeAll(memoryFileSystem(files), fake.layer);
  const outcome = await Effect.runPromise(runStage(stage, 0).pipe(Effect.provide(layer)));

  return { outcome, calls: fake.calls };
};
