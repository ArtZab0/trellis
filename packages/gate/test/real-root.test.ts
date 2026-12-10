import { Effect, FileSystem, Layer, Option } from "effect";
import { describe, expect, it } from "vitest";
import { scriptedToolRunner, staticStage } from "../src/index.js";
import { runStage } from "../src/run-stage.js";

const linked = "/link/repo";
const real = "/real/repo";

/** A file system where `/link/repo` is a symlink to `/real/repo`. */
const fs = Layer.succeed(
  FileSystem.FileSystem,
  FileSystem.makeNoop({
    realPath: (path) => Effect.succeed(path.replace(linked, real)),
    readFileString: () => Effect.succeed(""),
  }),
);

const clean = (tool: string) => ({
  exitCode: 0,
  stdout: tool === "eslint" ? "[]" : '{"summary":{"violations":[]}}',
  stderr: "",
});

describe("a root reached through a symlink", () => {
  it("strips the real path of the root from messages and files, not just the given one", async () => {
    const fake = scriptedToolRunner((request) =>
      request.tool === "tsc"
        ? {
            exitCode: 2,
            stdout: `${real}/src/a.ts(3,1): error TS2322: bad type in ${real}/src/b.ts and ${linked}/src/c.ts`,
            stderr: "",
          }
        : clean(request.tool),
    );

    const outcome = await Effect.runPromise(
      runStage(staticStage({ root: linked }), 0).pipe(
        Effect.provide(Layer.mergeAll(fs, fake.layer)),
      ),
    );

    const failure = Option.getOrUndefined(outcome.failure);

    expect(failure?.findings).toEqual([
      { message: "bad type in src/b.ts and src/c.ts", file: "src/a.ts", line: 3, rule: "TS2322" },
    ]);
    expect(JSON.stringify(failure)).not.toContain("/real/repo");
  });
});
