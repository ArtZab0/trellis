import { Data, Effect, Schema } from "effect";
import { Certificate, type GateReport } from "@trellis/schema";

/** The report did not pass, so no certificate can be issued (GATE-05). */
export class NotPassing extends Data.TaggedError("NotPassing")<{ readonly reason: string }> {}

/**
 * Issue a certificate from a gate report. Succeeds only when every stage passed or is
 * `not-in-pipeline` and at least one passed (decoding drops `failures`); subject, inputs and reproHash are copied unchanged.
 */
export const issue = (report: GateReport): Effect.Effect<Certificate, NotPassing> => {
  return Schema.decodeUnknownEffect(Certificate)(report).pipe(
    Effect.mapError((error) => new NotPassing({ reason: error.message })),
  );
};
