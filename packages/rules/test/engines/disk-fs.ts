import { existsSync, readdirSync, readFileSync, type Stats, statSync } from "node:fs";
import { Brand, Effect, FileSystem, Option, PlatformError } from "effect";

const notFound = (method: string, path: string) =>
  PlatformError.systemError({
    _tag: "NotFound",
    module: "FileSystem",
    method,
    description: "not found",
    pathOrDescriptor: path,
  });

const size = Brand.nominal<FileSystem.File.Info["size"]>();

const info = (st: Stats): FileSystem.File.Info => ({
  type: st.isDirectory() ? "Directory" : "File",
  mtime: Option.some(st.mtime),
  atime: Option.some(st.atime),
  birthtime: Option.some(st.birthtime),
  dev: BigInt(st.dev),
  ino: Option.some(BigInt(st.ino)),
  mode: st.mode,
  nlink: Option.some(BigInt(st.nlink)),
  uid: Option.some(st.uid),
  gid: Option.some(st.gid),
  rdev: Option.some(BigInt(st.rdev)),
  size: size(BigInt(st.size)),
  blksize: Option.some(size(BigInt(st.blksize))),
  blocks: Option.some(BigInt(st.blocks)),
});

/** The real disk, read-only, behind the FileSystem service. */
export const diskFs = FileSystem.makeNoop({
  exists: (path) => Effect.succeed(existsSync(path)),
  readFileString: (path) =>
    existsSync(path)
      ? Effect.succeed(readFileSync(path, "utf8"))
      : Effect.fail(notFound("readFileString", path)),
  stat: (path) =>
    existsSync(path) ? Effect.succeed(info(statSync(path))) : Effect.fail(notFound("stat", path)),
  readDirectory: (path) =>
    existsSync(path)
      ? Effect.succeed(readdirSync(path, { encoding: "utf8" }))
      : Effect.fail(notFound("readDirectory", path)),
});
