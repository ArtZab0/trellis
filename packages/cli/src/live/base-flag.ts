import { Effect, Option, Schema } from "effect";
import { parseArgv } from "../args.js";
import { UsageError } from "../registry.js";

const Base = Schema.optionalKey(Schema.NonEmptyString);

/** The `--base` flag: `none` when absent; a bare or empty `--base` is a usage error. */
export const parseBase = (
  argv: ReadonlyArray<string>,
): Effect.Effect<Option.Option<string>, UsageError> =>
  Effect.sync(() => parseArgv(argv).flags).pipe(
    Effect.flatMap((flags) =>
      Schema.decodeUnknownEffect(Schema.Struct({ base: Base }))(
        "base" in flags ? { base: flags["base"] } : {},
      ),
    ),
    Effect.map((args) => Option.fromNullishOr(args.base)),
    Effect.mapError(
      () =>
        new UsageError({
          message: "trellis gate: --base needs a git ref, e.g. --base=origin/main",
        }),
    ),
  );
