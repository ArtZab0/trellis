import { sha256 } from "@trellis/schema";
import { Effect, FileSystem } from "effect";
import { computeOrigin } from "../provenance/origin.js";
import type { OriginOf } from "../stages/tap.js";
import { runTool } from "../tool-runner.js";
import { lastChangeInConstitutionPr } from "./provenance-git.js";

const emptyDigests: ReadonlySet<string> = new Set();

const originFor = (root: string, dir: string, file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = dir === "." ? file : `${dir}/${file}`;
    const text = yield* fs.readFileString(`${root}/${path}`).pipe(Effect.orElseSucceed(() => ""));
    const human = yield* lastChangeInConstitutionPr(root, path).pipe(
      Effect.orElseSucceed(() => false),
    );

    // Spec-generated, external-suite and reference evidence is empty until those producers exist.
    return computeOrigin({
      contentDigest: sha256(text),
      specGeneratedDigests: emptyDigests,
      externalSuiteDigests: emptyDigests,
      isReferenceRun: false,
      lastChangeInConstitutionPr: human,
    });
  });

/**
 * Computes the origin of every tracked test file in one package (git evidence only), and returns a
 * lookup by file path relative to the package; unknown files are `implementer`.
 */
export const gitOriginOf = (root: string, dir: string) =>
  Effect.gen(function* () {
    const listed = yield* runTool({
      tool: "git",
      args: ["ls-files", "--", dir === "." ? "." : `${dir}/`],
      cwd: root,
    }).pipe(
      Effect.map((result) => (result.exitCode === 0 ? result.stdout : "")),
      Effect.orElseSucceed(() => ""),
    );

    const prefix = dir === "." ? "" : `${dir}/`;

    const files = listed
      .split("\n")
      .filter((line) => line.endsWith(".test.ts") || line.endsWith(".test.tsx"))
      .map((line) => line.slice(prefix.length));

    const entries = yield* Effect.forEach(files, (file) =>
      Effect.map(originFor(root, dir, file), (origin) => [file, origin] as const),
    );

    const table = new Map(entries);
    const lookup: OriginOf = (file) => table.get(file) ?? "implementer";

    return lookup;
  });
