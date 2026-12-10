import { bundleFromJSON } from "@sigstore/bundle";
import { TrustedRoot } from "@sigstore/protobuf-specs";
import { PolicyError, toSignedEntity, toTrustMaterial, Verifier } from "@sigstore/verify";
import { Data, Effect, Schema } from "effect";
import { Certificate, sha256 } from "@trellis/schema";
import { CERTIFICATE_PAYLOAD_TYPE, type DsseBundle } from "./signer.js";

/** The signer is not the trusted identity (Fulcio SAN or OIDC issuer differ). */
export class WrongIdentity extends Data.TaggedError("WrongIdentity")<{ readonly reason: string }> {}

/** The signed payload is not the certificate JSON that was presented. */
export class DigestMismatch extends Data.TaggedError("DigestMismatch")<{
  readonly signed: string;
  readonly presented: string;
}> {}

/** The DSSE envelope does not carry a Trellis certificate payload type. */
export class WrongPayloadType extends Data.TaggedError("WrongPayloadType")<{
  readonly expected: string;
  readonly actual: string;
}> {}

/** The certificate is for a different commit or repo than expected. */
export class SubjectMismatch extends Data.TaggedError("SubjectMismatch")<{
  readonly expected: string;
  readonly actual: string;
}> {}

/** The bundle has no Rekor transparency log entry. */
export class NoTlogEntry extends Data.TaggedError("NoTlogEntry")<{ readonly reason: string }> {}

/** The bundle is malformed, or its signature, certificate chain or Rekor proof does not verify. */
export class InvalidSignature extends Data.TaggedError("InvalidSignature")<{
  readonly reason: string;
}> {}

export type VerifyError =
  | WrongIdentity
  | DigestMismatch
  | SubjectMismatch
  | WrongPayloadType
  | NoTlogEntry
  | InvalidSignature;

export interface VerifyOptions {
  /** Expected Fulcio identity: certificate SAN and OIDC issuer. */
  readonly identity: { readonly subjectAlternativeName: string; readonly issuer: string };
  /** The commit the certificate must be for. */
  readonly commit: string;
  /** The repository the certificate must be for. */
  readonly repo: string;
  /** The certificate JSON presented next to the bundle. */
  readonly certificateJson: string;
  /** Sigstore trusted root JSON (public-good root from TUF, or a test root). */
  readonly trustedRoot: object;
}

const DsseBundleJson = Schema.Struct({
  dsseEnvelope: Schema.Struct({ payload: Schema.String, payloadType: Schema.String }),
  verificationMaterial: Schema.Struct({
    tlogEntries: Schema.optional(Schema.Array(Schema.Unknown)),
  }),
});

const reason = (cause: Error): string => cause.message;

const runVerifier = (bundleJson: DsseBundle, options: VerifyOptions) =>
  Effect.try({
    try: () => {
      const trust = toTrustMaterial(TrustedRoot.fromJSON(options.trustedRoot));
      const entity = toSignedEntity(bundleFromJSON(bundleJson));

      new Verifier(trust, { tlogThreshold: 1 }).verify(entity, {
        subjectAlternativeName: options.identity.subjectAlternativeName,
        extensions: { issuer: options.identity.issuer },
      });
    },
    catch: (cause): VerifyError =>
      cause instanceof PolicyError
        ? new WrongIdentity({ reason: cause.message })
        : new InvalidSignature({
            reason: cause instanceof Error ? reason(cause) : "verification failed",
          }),
  });

/** Strict decode of the signed payload: unknown fields are rejected. */
export const parseCertificate = (signed: string) =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(Certificate), { onExcessProperty: "error" })(
    signed,
  ).pipe(Effect.mapError((cause) => new InvalidSignature({ reason: cause.message })));

/**
 * Verify a signed certificate bundle (JSON form): Fulcio identity, signature, Rekor entry, that the
 * signed payload is the presented certificate JSON, and that it is for `options.commit`.
 */
export const verify = (
  bundleJson: DsseBundle,
  options: VerifyOptions,
): Effect.Effect<Certificate, VerifyError> =>
  Effect.gen(function* () {
    const shape = yield* Schema.decodeUnknownEffect(DsseBundleJson)(bundleJson).pipe(
      Effect.mapError((cause) => new InvalidSignature({ reason: cause.message })),
    );

    if ((shape.verificationMaterial.tlogEntries ?? []).length === 0) {
      return yield* new NoTlogEntry({ reason: "bundle has no Rekor entry" });
    }

    if (shape.dsseEnvelope.payloadType !== CERTIFICATE_PAYLOAD_TYPE) {
      return yield* new WrongPayloadType({
        expected: CERTIFICATE_PAYLOAD_TYPE,
        actual: shape.dsseEnvelope.payloadType,
      });
    }

    yield* runVerifier(bundleJson, options);

    const signed = Buffer.from(shape.dsseEnvelope.payload, "base64").toString("utf8");
    const presented = sha256(options.certificateJson);

    if (sha256(signed) !== presented) {
      return yield* new DigestMismatch({ signed: sha256(signed), presented });
    }

    const certificate = yield* parseCertificate(signed);

    if (certificate.subject.commit !== options.commit) {
      return yield* new SubjectMismatch({
        expected: options.commit,
        actual: certificate.subject.commit,
      });
    }

    if (certificate.subject.repo !== options.repo) {
      return yield* new SubjectMismatch({
        expected: options.repo,
        actual: certificate.subject.repo,
      });
    }

    return certificate;
  });
