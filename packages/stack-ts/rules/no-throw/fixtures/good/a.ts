import { Data, Effect } from "effect";

class NegativeError extends Data.TaggedError("NegativeError")<{}> {}

export const f = (x: number): Effect.Effect<number, NegativeError> =>
  x < 0 ? Effect.fail(new NegativeError()) : Effect.succeed(x);

export const d = (): Effect.Effect<never> => Effect.die("defect");
export const m = (): Effect.Effect<never> => Effect.dieMessage("defect");
