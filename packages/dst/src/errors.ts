import { Cause, Data, Effect } from "effect";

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

/**
 * Turns a tripwire defect into `NondeterminismError`, but only when every defect in the cause is a
 * tripwire defect; if any other defect is present the cause stays a defect.
 */
export const convertNondeterminism = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | NondeterminismError, R> =>
  Effect.catchCause(effect, (cause): Effect.Effect<never, E | NondeterminismError> => {
    const defects = cause.reasons.filter(Cause.isDieReason).map((reason) => reason.defect);
    const [first] = defects;

    return isDefect(first) && defects.every(isDefect)
      ? Effect.fail(new NondeterminismError({ source: first.source, detail: first.detail }))
      : Effect.failCause(cause);
  });
