import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { Brand, Effect, FileSystem, Option, PlatformError } from "effect";

const byteSize = Brand.nominal<FileSystem.File.Info["size"]>();

const reasonByCode = new Map<string, PlatformError.SystemErrorTag>([
  ["ENOENT", "NotFound"],
  ["EEXIST", "AlreadyExists"],
  ["EACCES", "PermissionDenied"],
  ["EPERM", "PermissionDenied"],
]);

const reasonOf = (cause: Error | string): PlatformError.SystemErrorTag => {
  const code = cause instanceof Error && "code" in cause ? String(cause.code) : "";

  return reasonByCode.get(code) ?? "Unknown";
};

const attempt = <A>(method: string, path: string, run: () => A) =>
  Effect.try({
    try: run,
    catch: (cause) =>
      PlatformError.systemError({
        _tag: reasonOf(cause instanceof Error ? cause : String(cause)),
        module: "FileSystem",
        method,
        description: cause instanceof Error ? cause.message : String(cause),
        pathOrDescriptor: path,
      }),
  });

/** The real disk, for the operations the CLI uses. */
export const nodeFileSystem = FileSystem.makeNoop({
  exists: (path) => attempt("exists", path, () => existsSync(path)),
  readFileString: (path) => attempt("readFileString", path, () => readFileSync(path, "utf8")),
  writeFileString: (path, data) =>
    attempt("writeFileString", path, () => {
      writeFileSync(path, data);
    }),
  makeDirectory: (path, options) =>
    attempt("makeDirectory", path, () => {
      mkdirSync(path, { recursive: options?.recursive ?? false });
    }),
  readLink: (path) => attempt("readLink", path, () => readlinkSync(path)),
  rename: (from, to) =>
    attempt("rename", from, () => {
      renameSync(from, to);
    }),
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
  readDirectory: (path, options) =>
    attempt("readDirectory", path, () =>
      readdirSync(path, { recursive: options?.recursive ?? false, encoding: "utf8" }),
    ),
});
