import { existsSync, readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { Brand, Effect, FileSystem, Layer, Option, PlatformError } from "effect";
import { runGate, type Stage } from "../src/index.js";
import { liveToolRunner } from "../src/live/tool-runner.js";
import { baseRun } from "./helpers.js";

const byteSize = Brand.nominal<FileSystem.File.Info["size"]>();

const attempt = <A>(method: string, path: string, run: () => A) =>
  Effect.try({
    try: run,
    catch: (cause) =>
      PlatformError.systemError({
        _tag: "NotFound",
        module: "FileSystem",
        method,
        description: cause instanceof Error ? cause.message : String(cause),
        pathOrDescriptor: path,
      }),
  });

/** A read-only view of the real disk: just what the stages read. */
const diskFileSystem = FileSystem.makeNoop({
  exists: (path) => attempt("exists", path, () => existsSync(path)),
  readFileString: (path) => attempt("readFileString", path, () => readFileSync(path, "utf8")),
  readLink: (path) => attempt("readLink", path, () => readlinkSync(path)),
  readDirectory: (path) =>
    attempt("readDirectory", path, () => readdirSync(path, { encoding: "utf8" })),
  stat: (path) =>
    attempt("stat", path, () => {
      const info = statSync(path, { bigint: true });

      return {
        type: info.isFile() ? "File" : info.isDirectory() ? "Directory" : "Unknown",
        mtime: Option.some(info.mtime),
        atime: Option.some(info.atime),
        birthtime: Option.some(info.birthtime),
        dev: info.dev,
        ino: Option.some(info.ino),
        mode: Number(info.mode),
        nlink: Option.some(info.nlink),
        uid: Option.some(Number(info.uid)),
        gid: Option.some(Number(info.gid)),
        rdev: Option.some(info.rdev),
        size: byteSize(info.size),
        blksize: Option.some(byteSize(info.blksize)),
        blocks: Option.some(info.blocks),
      };
    }),
});

/** Layers for live runs: the real disk (read-only use) and the live tool runner. */
export const liveLayer = Layer.mergeAll(
  Layer.succeed(FileSystem.FileSystem, diskFileSystem),
  liveToolRunner,
);

/** The absolute path of a fixture project, such as `fixtures/static/pass`. */
export const fixtureRoot = (name: string): string => resolve(import.meta.dirname, "fixtures", name);

/** Runs one stage live on its own and returns the report. */
export const runLive = (stage: Stage) =>
  Effect.runPromise(runGate(baseRun([stage])).pipe(Effect.provide(liveLayer)));
