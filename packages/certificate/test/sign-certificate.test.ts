import { Effect, Exit, Layer, Schema } from "effect";
import { Certificate, canonicalJson } from "@trellis/schema";
import { describe, expect, it } from "vitest";
import {
  CERTIFICATE_PAYLOAD_TYPE,
  FakeSigner,
  issue,
  signCertificate,
  Signer,
  SigningFailed,
} from "../src/index.js";
import { baseReport } from "./fixture.js";

const certificate = (): Effect.Effect<Certificate> => issue(baseReport).pipe(Effect.orDie);

describe("signCertificate", () => {
  it("signs the canonical certificate JSON into a DSSE envelope", async () => {
    const result = await Effect.runPromise(
      certificate().pipe(Effect.flatMap(signCertificate), Effect.provide(FakeSigner)),
    );
    const cert = await Effect.runPromise(certificate());
    const decoded = Schema.decodeUnknownSync(
      Schema.Struct({
        dsseEnvelope: Schema.Struct({ payload: Schema.String, payloadType: Schema.String }),
      }),
    )(result.bundle);

    expect(result.certificateJson).toBe(canonicalJson(cert));
    expect(decoded.dsseEnvelope.payloadType).toBe(CERTIFICATE_PAYLOAD_TYPE);
    expect(Buffer.from(decoded.dsseEnvelope.payload, "base64").toString()).toBe(
      result.certificateJson,
    );
  });

  it("surfaces signer failures as SigningFailed", async () => {
    const failing = Layer.succeed(Signer, {
      sign: () => Effect.fail(new SigningFailed({ reason: "no OIDC token" })),
    });
    const exit = await Effect.runPromiseExit(
      certificate().pipe(Effect.flatMap(signCertificate), Effect.provide(failing)),
    );

    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain("SigningFailed");
  });
});
