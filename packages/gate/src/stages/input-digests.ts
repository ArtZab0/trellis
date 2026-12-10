import { sha256 } from "@trellis/schema";
import { Effect, FileSystem, Option, Schema } from "effect";
import type { DigestString } from "../stage.js";
import { cmp } from "./findings.js";
import { listFiles } from "./stack-rules-files.js";

const decodeVersions = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      devDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    }),
  ),
);

/** A file's text, or a marker naming the missing file; stage inputs must not fail on a missing file. */
export const readOrMarker = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.readFileString(path).pipe(Effect.orElseSucceed(() => `missing:${path}`));
  });

/** `name@version` for each wanted tool in the root `package.json`, in the order asked. */
export const pinnedVersions = (root: string, names: ReadonlyArray<string>) =>
  Effect.map(readOrMarker(`${root}/package.json`), (text) => {
    const found = Option.getOrUndefined(decodeVersions(text));
    const all = { ...found?.dependencies, ...found?.devDependencies };

    return names.map((name) => `${name}@${all[name] ?? "unpinned"}`).join(",");
  });

/** One digest per input: each file's text, then the pinned tool versions. */
export const digestInputs = (
  root: string,
  files: ReadonlyArray<string>,
  tools: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<DigestString>, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const texts = yield* Effect.forEach(files, (file) => readOrMarker(`${root}/${file}`));
    const versions = yield* pinnedVersions(root, tools);

    return [...texts, versions].map(sha256);
  });

/**
 * One digest of many files: each path (deduplicated, code-unit sorted) with its text, or a marker
 * when it cannot be read. Changing, adding or removing any listed file changes the digest.
 */
export const filesDigest = (
  root: string,
  files: ReadonlyArray<string>,
): Effect.Effect<DigestString, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const sorted = [...new Set(files)].sort(cmp);
    const texts = yield* Effect.forEach(sorted, (file) => readOrMarker(`${root}/${file}`));
    const parts = sorted.map((file, index) => `${file}\n${sha256(texts[index] ?? "")}`);

    return sha256(parts.join("\n"));
  });

/**
 * One digest of every file under each directory (code-unit sorted, content-hashed). A directory
 * that cannot be listed digests as an unreadable marker, so fixing it changes the digest.
 */
export const treeDigest = (
  dirs: ReadonlyArray<string>,
): Effect.Effect<DigestString, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const parts = yield* Effect.forEach([...new Set(dirs)].sort(cmp), (dir) =>
      listFiles(dir).pipe(
        Effect.flatMap((files) => filesDigest(dir, files)),
        Effect.catch((error) => Effect.succeed(`unreadable:${error.message}`)),
        Effect.map((digest) => `${dir}\n${digest}`),
      ),
    );

    return sha256(parts.join("\n"));
  });
