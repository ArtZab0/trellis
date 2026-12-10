import { CIContextProvider, DSSEBundleBuilder, FulcioSigner, RekorWitness } from "@sigstore/sign";
import { Effect, Layer } from "effect";
import { Signer, SigningFailed } from "../signer.js";

const FULCIO_URL = "https://fulcio.sigstore.dev";
const REKOR_URL = "https://rekor.sigstore.dev";

/** Keyless Sigstore signing: GitHub OIDC token, Fulcio certificate, Rekor entry. */
export const SigstoreSigner: Layer.Layer<Signer> = Layer.succeed(Signer, {
  sign: (payload, payloadType) =>
    Effect.tryPromise({
      try: () =>
        new DSSEBundleBuilder({
          signer: new FulcioSigner({
            fulcioBaseURL: FULCIO_URL,
            identityProvider: new CIContextProvider("sigstore"),
          }),
          witnesses: [new RekorWitness({ rekorBaseURL: REKOR_URL })],
        }).create({ data: Buffer.from(payload), type: payloadType }),
      catch: (error) => new SigningFailed({ reason: String(error) }),
    }),
});
