import { sha256 } from "@trellis/schema";
import { Effect, FileSystem, Layer } from "effect";
import { describe, expect, it } from "vitest";
import { scriptedToolRunner } from "../src/index.js";
import { gitOriginOf } from "../src/live/provenance-origin.js";

const files: Record<string, string> = { "/repo/pkg/a.test.ts": "a", "/repo/pkg/b.test.ts": "b" };

const fsLayer = Layer.succeed(
  FileSystem.FileSystem,
  FileSystem.makeNoop({
    readFileString: (path) => Effect.succeed(files[path] ?? ""),
  }),
);

describe("gitOriginOf", () => {
  it("marks files from constitution commits human and the rest implementer", async () => {
    const fake = scriptedToolRunner((request) => {
      if (request.args[0] === "ls-files") {
        return { exitCode: 0, stdout: "pkg/a.test.ts\npkg/b.test.ts\npkg/src/x.ts\n", stderr: "" };
      }

      if (request.args[0] === "status") return { exitCode: 0, stdout: "", stderr: "" };

      if (request.args[0] === "log") {
        const isA = request.args.some((arg) => arg.endsWith("a.test.ts"));

        return { exitCode: 0, stdout: isA ? "c1\n" : "c2\n", stderr: "" };
      }

      const isC1 = request.args.includes("c1");

      return { exitCode: 0, stdout: isC1 ? ".trellis/constitution.yaml\n" : "other\n", stderr: "" };
    });

    const lookup = await Effect.runPromise(
      gitOriginOf("/repo", "pkg").pipe(Effect.provide(Layer.merge(fake.layer, fsLayer))),
    );

    expect(lookup("a.test.ts")).toBe("human");
    expect(lookup("b.test.ts")).toBe("implementer");
    expect(lookup("unknown.test.ts")).toBe("implementer");
    expect(sha256("a")).not.toBe(sha256("b"));
  });
});
