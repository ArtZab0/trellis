import { issue, signCertificate, Signer } from "@trellis/certificate";
import { canonicalJson, type GateReport } from "@trellis/schema";
import { Effect, FileSystem, type Layer } from "effect";
import { ConfigError } from "../registry.js";

const config = (message: string) => new ConfigError({ message });

/**
 * Issues the certificate for a passing full run and writes `certificate.json` (canonical JSON) under
 * `cwd`; with a signer also `certificate.sigstore.json`. Returns the lines to add to the report.
 */
export const certify = (
  report: GateReport,
  cwd: string,
  signer: Layer.Layer<Signer> | undefined,
): Effect.Effect<ReadonlyArray<string>, ConfigError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    const certificate = yield* issue(report).pipe(
      Effect.mapError((error) => config(`trellis gate: cannot certify: ${error.reason}`)),
    );

    const write = (name: string, data: string) =>
      fs
        .writeFileString(`${cwd}/${name}`, data)
        .pipe(
          Effect.mapError((error) =>
            config(`trellis gate: cannot write ${name}: ${error.message}`),
          ),
        );

    if (signer === undefined) {
      yield* write("certificate.json", canonicalJson(certificate));

      return [
        "certificate.json written",
        "not signed: no OIDC environment (run in GitHub Actions with id-token: write)",
      ];
    }

    const signed = yield* signCertificate(certificate).pipe(
      Effect.provide(signer),
      Effect.mapError((error) => config(`trellis gate: signing failed: ${error.reason}`)),
    );

    yield* write("certificate.json", signed.certificateJson);
    yield* write("certificate.sigstore.json", JSON.stringify(signed.bundle));

    return ["certificate.json written", "certificate.sigstore.json written (signed)"];
  });
