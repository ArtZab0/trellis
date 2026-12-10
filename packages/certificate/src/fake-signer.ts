import { Effect, Layer } from "effect";
import { Signer } from "./signer.js";

/** What the fake signer put in its bundle: the DSSE envelope with a placeholder signature. */
export interface FakeBundle {
  readonly dsseEnvelope: {
    readonly payload: string;
    readonly payloadType: string;
    readonly signatures: ReadonlyArray<{ readonly sig: string }>;
  };
}

/** A signer for tests: no network, base64 payload, fixed signature. */
export const FakeSigner: Layer.Layer<Signer> = Layer.succeed(Signer, {
  sign: (payload, payloadType) =>
    Effect.succeed<FakeBundle>({
      dsseEnvelope: {
        payload: Buffer.from(payload).toString("base64"),
        payloadType,
        signatures: [{ sig: "fake" }],
      },
    }),
});
