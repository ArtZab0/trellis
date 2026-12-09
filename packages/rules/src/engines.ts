import { Effect, type FileSystem, Layer } from "effect";
import { astGrepEngine } from "./engines/ast-grep.js";
import { eslintEngine } from "./engines/eslint.js";
import { trellisEngine } from "./engines/trellis.js";
import { dependencyCruiserEngine } from "./live/dependency-cruiser.js";
import { Engines } from "./types.js";

/**
 * The `Engines` service with all four engines registered by their manifest `engine` id:
 * `eslint`, `ast-grep`, `dependency-cruiser` and `trellis`. Needs a `FileSystem`.
 */
export const engines: Layer.Layer<Engines, never, FileSystem.FileSystem> = Layer.effect(
  Engines,
  Effect.gen(function* () {
    const all = yield* Effect.all([
      eslintEngine,
      astGrepEngine,
      dependencyCruiserEngine,
      trellisEngine,
    ]);
    return new Map(all.map((e) => [e.id, e]));
  }),
);
