import { Effect } from "effect";
import { canonicalJson, type Certificate } from "@trellis/schema";
import { CERTIFICATE_PAYLOAD_TYPE, Signer, type DsseBundle, type SigningFailed } from "./signer.js";

/** The canonical certificate JSON that was signed, and its DSSE bundle. */
export interface SignedCertificate {
  readonly certificateJson: string;
  readonly bundle: DsseBundle;
}

/** Sign the canonical JSON of `certificate` into a DSSE bundle. */
export const signCertificate = (
  certificate: Certificate,
): Effect.Effect<SignedCertificate, SigningFailed, Signer> =>
  Effect.gen(function* () {
    const signer = yield* Signer;
    const certificateJson = canonicalJson(certificate);

    const bundle = yield* signer.sign(
      new TextEncoder().encode(certificateJson),
      CERTIFICATE_PAYLOAD_TYPE,
    );

    return { certificateJson, bundle };
  });
