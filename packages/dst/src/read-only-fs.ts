import { Effect, FileSystem, Layer, PlatformError, Sink } from "effect";

const reason: PlatformError.SystemErrorTag = "PermissionDenied";

const denied = (method: string, path: string) =>
  Effect.fail(
    PlatformError.systemError({
      _tag: reason,
      module: "FileSystem",
      method,
      description: "the gate file system is read-only",
      pathOrDescriptor: path,
    }),
  );

/** Wraps a FileSystem: reads delegate to it, writes fail with a PermissionDenied PlatformError. */
export const readOnlyFileSystem = (inner: FileSystem.FileSystem): FileSystem.FileSystem =>
  FileSystem.makeNoop({
    exists: (path) => inner.exists(path),
    readFile: (path) => inner.readFile(path),
    readFileString: (path, encoding) => inner.readFileString(path, encoding),
    readDirectory: (path, options) => inner.readDirectory(path, options),
    readLink: (path) => inner.readLink(path),
    realPath: (path) => inner.realPath(path),
    stat: (path) => inner.stat(path),
    lstat: (path) => inner.lstat(path),
    glob: (pattern, options) => inner.glob(pattern, options),
    readDirectoryEntries: (path) => inner.readDirectoryEntries(path),
    stream: (path, options) => inner.stream(path, options),
    watch: (path, options) => inner.watch(path, options),
    open: (path, options) =>
      options?.flag === undefined || options.flag === "r"
        ? inner.open(path, options)
        : denied("open", path),
    sink: (path) => Sink.fromEffect(denied("sink", path)),
    makeTempDirectoryScoped: () => denied("makeTempDirectoryScoped", ""),
    makeTempFileScoped: () => denied("makeTempFileScoped", ""),
    access: (path, options) => inner.access(path, options),
    writeFile: (path) => denied("writeFile", path),
    writeFileString: (path) => denied("writeFileString", path),
    makeDirectory: (path) => denied("makeDirectory", path),
    makeTempDirectory: () => denied("makeTempDirectory", ""),
    makeTempFile: () => denied("makeTempFile", ""),
    remove: (path) => denied("remove", path),
    rename: (from) => denied("rename", from),
    copy: (from) => denied("copy", from),
    copyFile: (from) => denied("copyFile", from),
    chmod: (path) => denied("chmod", path),
    chown: (path) => denied("chown", path),
    link: (from) => denied("link", from),
    symlink: (from) => denied("symlink", from),
    truncate: (path) => denied("truncate", path),
    utimes: (path) => denied("utimes", path),
  });

/** A layer providing `readOnlyFileSystem` over the FileSystem in context. */
export const readOnlyFileSystemLayer: Layer.Layer<
  FileSystem.FileSystem,
  never,
  FileSystem.FileSystem
> = Layer.effect(FileSystem.FileSystem, Effect.map(FileSystem.FileSystem, readOnlyFileSystem));
