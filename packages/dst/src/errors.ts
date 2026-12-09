import { Cause, Data, Effect, Option, Result } from "effect";

/** Which nondeterministic source a stage touched. */
export type NondeterminismSource = "clock" | "network";

/** A stage read a nondeterministic source: the wall clock or the network. */
export class NondeterminismError extends Data.TaggedError("NondeterminismError")<{
  readonly source: NondeterminismSource;
  readonly detail: string;
}> {}

/** The defect a tripwire dies with; only `convertNondeterminism` turns it into a typed error. */
export class NondeterminismDefect extends Data.TaggedError("NondeterminismDefect")<{
  readonly source: NondeterminismSource;
  readonly detail: string;
}> {}

const isDefect = (value: unknown): value is NondeterminismDefect =>
  value instanceof NondeterminismDefect;

/** Turns a tripwire defect into `NondeterminismError`; any other defect passes through unchanged. */
export const convertNondeterminism = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | NondeterminismError, R> =>
  Effect.catchCause(effect, (cause): Effect.Effect<never, E | NondeterminismError> => {
    const found = Cause.findDie(cause);
    const defect = Result.isSuccess(found) ? Option.some(found.success.defect) : Option.none();

    return Option.isSome(defect) && isDefect(defect.value)
      ? Effect.fail(
          new NondeterminismError({ source: defect.value.source, detail: defect.value.detail }),
        )
      : Effect.failCause(cause);
  });
