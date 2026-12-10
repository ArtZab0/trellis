import { Context, Data, Effect } from "effect";

/** DSSE payload type of a signed certificate. */
export const CERTIFICATE_PAYLOAD_TYPE = "application/vnd.trellis.certificate+json";

/** A Sigstore bundle holding the DSSE envelope; opaque to everything but the verifier. */
export type DsseBundle = object;

/** Signing failed (no OIDC token, Fulcio or Rekor unreachable, ...). */
export class SigningFailed extends Data.TaggedError("SigningFailed")<{ readonly reason: string }> {}

export interface SignerShape {
  /** Wrap `payload` in a DSSE envelope of `payloadType` and sign it. */
  readonly sign: (
    payload: Uint8Array,
    payloadType: string,
  ) => Effect.Effect<DsseBundle, SigningFailed>;
}

/** Signs payloads; live = Sigstore keyless, tests = fake. */
export class Signer extends Context.Service<Signer, SignerShape>()("trellis/Signer") {}
