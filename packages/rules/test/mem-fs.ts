import { Effect, FileSystem, PlatformError } from "effect";

/** A read-only in-memory FileSystem: `readFileString` serves `files`, keyed by absolute path. */
export const memFs = (files: ReadonlyMap<string, string>): FileSystem.FileSystem =>
  FileSystem.makeNoop({
    readFileString: (path) => {
      const text = files.get(path);

      return text === undefined
        ? Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "FileSystem",
              method: "readFileString",
              description: "File not found",
              pathOrDescriptor: path,
            }),
          )
        : Effect.succeed(text);
    },
  });
