import { Effect, type FileSystem, Layer } from "effect";
import { astGrepEngine } from "./engines/ast-grep.js";
import { eslintEngine } from "./engines/eslint.js";
import { trellisEngine } from "./engines/trellis.js";
import { dependencyCruiserEngine } from "./live/dependency-cruiser.js";
import { type OxlintOptions, oxlintEngine } from "./live/oxlint.js";
import { Engines } from "./types.js";

/**
 * The `Engines` service with all five engines registered by their manifest `engine` id:
 * `eslint`, `ast-grep`, `dependency-cruiser`, `trellis` and `oxlint`. The oxlint engine
 * registers only the JS plugins given here (ADR-0019). Needs a `FileSystem`.
 */
export const makeEngines = (
  oxlint: OxlintOptions,
): Layer.Layer<Engines, never, FileSystem.FileSystem> =>
  Layer.effect(
    Engines,
    Effect.gen(function* () {
      const all = yield* Effect.all([
        eslintEngine,
        astGrepEngine,
        dependencyCruiserEngine,
        trellisEngine,
        oxlintEngine(oxlint),
      ]);

      return new Map(all.map((e) => [e.id, e]));
    }),
  );

/** `makeEngines` with no oxlint JS plugins (built-in oxlint rules only). */
export const engines: Layer.Layer<Engines, never, FileSystem.FileSystem> = makeEngines({
  plugins: [],
});
