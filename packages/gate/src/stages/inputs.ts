import { Effect, FileSystem, Option } from "effect";
import { sha256 } from "@trellis/schema";
import type { DigestString } from "../stage.js";
import { unmeasuredDigest } from "../unmeasured.js";

/**
 * Digests of the files a stage reads, in the order given: the lockfile, the pinned tool versions
 * (`package.json`) and the tool's config. A file that cannot be read gets the unmeasured digest.
 */
export const fileDigests = (
  root: string,
  files: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<DigestString>, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* Effect.forEach(files, (file) =>
      fs
        .readFileString(`${root}/${file}`)
        .pipe(
          Effect.option,
          Effect.map(Option.match({ onNone: () => unmeasuredDigest, onSome: sha256 })),
        ),
    );
  });
