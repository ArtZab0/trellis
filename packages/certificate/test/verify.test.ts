import { readFileSync } from "node:fs";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { verify, type VerifyOptions } from "../src/index.js";
import { parseCertificate } from "../src/verify.js";

// Recorded offline with @sigstore/sign 4.1.0 against @sigstore/mock (ephemeral Fulcio CA,
// CT log and Rekor sharing one key); fixtures/root.json is the matching trusted root.
const read = (name: string): string =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8");
const parse = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const bundle = parse(read("bundle.json"));
const certificateJson = read("cert.json");
const base: VerifyOptions = {
  identity: {
    subjectAlternativeName:
      "https://github.com/ArtZab0/trellis/.github/workflows/trellis-gate.yml@refs/heads/main",
    issuer: "https://token.actions.githubusercontent.com",
  },
  commit: "a".repeat(40),
  repo: "example/repo",
  certificateJson,
  trustedRoot: parse(read("root.json")),
};

const tagOf = (b: object, o: Partial<VerifyOptions> = {}): Promise<string> =>
  Effect.runPromise(
    verify(b, { ...base, ...o }).pipe(
      Effect.match({ onSuccess: () => "ok", onFailure: (e) => e._tag }),
    ),
  );

describe("verify (GATE-05)", () => {
  it("accepts a valid recorded bundle", async () => {
    expect(await tagOf(bundle)).toBe("ok");
  });

  it("rejects a wrong signer identity or issuer", async () => {
    const identity = base.identity;
    expect(
      await tagOf(bundle, {
        identity: { ...identity, subjectAlternativeName: "https://x/y" },
      }),
    ).toBe("WrongIdentity");
    expect(
      await tagOf(bundle, {
        identity: { ...identity, issuer: "https://evil.example" },
      }),
    ).toBe("WrongIdentity");
  });

  it("matches the identity exactly (near misses fail)", async () => {
    const { identity } = base;
    const san = identity.subjectAlternativeName;
    for (const subjectAlternativeName of [
      san + "2",
      san.replace("refs/heads/main", "refs/heads/dev"),
    ]) {
      expect(await tagOf(bundle, { identity: { ...identity, subjectAlternativeName } })).toBe(
        "WrongIdentity",
      );
    }
    expect(await tagOf(bundle, { identity: { ...identity, issuer: identity.issuer + "/" } })).toBe(
      "WrongIdentity",
    );
  });

  it("rejects a certificate for a different repo", async () => {
    expect(await tagOf(bundle, { repo: "other/repo" })).toBe("SubjectMismatch");
  });

  it("rejects a wrong DSSE payload type", async () => {
    const env = bundle["dsseEnvelope"] as object;
    expect(await tagOf({ ...bundle, dsseEnvelope: { ...env, payloadType: "text/plain" } })).toBe(
      "WrongPayloadType",
    );
  });

  it("rejects modified certificate JSON", async () => {
    expect(
      await tagOf(bundle, {
        certificateJson: certificateJson.replace("example", "evil"),
      }),
    ).toBe("DigestMismatch");
  });

  it("rejects a certificate for a different commit", async () => {
    expect(await tagOf(bundle, { commit: "b".repeat(40) })).toBe("SubjectMismatch");
  });

  it("rejects a bundle without a Rekor entry", async () => {
    const stripped = {
      ...bundle,
      verificationMaterial: {
        ...(bundle["verificationMaterial"] as object),
        tlogEntries: [],
      },
    };
    expect(await tagOf(stripped)).toBe("NoTlogEntry");
  });

  it("rejects a tampered signature or payload, and garbage", async () => {
    const env = bundle["dsseEnvelope"] as {
      payload: string;
      signatures: Array<{ sig: string }>;
    };
    const sig = env.signatures[0]?.sig ?? "";
    const flipped = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
    const badSig = {
      ...bundle,
      dsseEnvelope: { ...env, signatures: [{ sig: flipped }] },
    };
    const payload = Buffer.from(env.payload, "base64").toString().replace("example", "evil");
    const badPayload = {
      ...bundle,
      dsseEnvelope: {
        ...env,
        payload: Buffer.from(payload).toString("base64"),
      },
    };
    expect(await tagOf(badSig)).toBe("InvalidSignature");
    expect(await tagOf(badPayload, { certificateJson: payload })).toBe("InvalidSignature");
    expect(await tagOf({ nope: 1 })).toBe("InvalidSignature");
  });

  it("rejects a signed payload with extra fields", async () => {
    const extra = JSON.stringify({ ...JSON.parse(certificateJson), injected: true });
    const tag = await Effect.runPromise(
      parseCertificate(extra).pipe(
        Effect.match({ onSuccess: () => "ok", onFailure: (e) => e._tag }),
      ),
    );
    expect(tag).toBe("InvalidSignature");
    expect(
      await Effect.runPromise(
        parseCertificate(certificateJson).pipe(
          Effect.match({ onSuccess: () => "ok", onFailure: (e) => e._tag }),
        ),
      ),
    ).toBe("ok");
  });
});
