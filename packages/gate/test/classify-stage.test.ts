import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadProject, tierOf } from "@trellis/core";
import { Effect, Layer, Option } from "effect";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifyStage, DiffError, scriptedToolRunner } from "../src/index.js";
import type { Diff, DiffSourceShape } from "../src/index.js";
import { runStage } from "../src/run-stage.js";
import { failing } from "./helpers.js";
import { memoryFileSystem } from "./stage-helpers.js";

const repo = join(import.meta.dirname, "..", "..", "..");
const read = (name: string): string => readFileSync(join(repo, ".trellis", name), "utf8");

const files = {
  "/p/.trellis/trellis.yaml": read("trellis.yaml"),
  "/p/.trellis/constitution.yaml": read("constitution.yaml"),
};

const edit = (path: string, text = "x"): Diff[number] => ({
  path,
  change: "modified",
  baseText: Option.some("a"),
  headText: Option.some(text),
});

const sourceOf = (diff: Diff, head = "h1"): DiffSourceShape => ({
  diff: () => Effect.succeed(diff),
  revisions: () => Effect.succeed({ base: "b1", head }),
});

const run = (source: DiffSourceShape) =>
  Effect.runPromise(
    runStage(classifyStage({ root: "/p", source, base: Option.none() }), 0).pipe(
      Effect.provide(
        Layer.mergeAll(
          memoryFileSystem(files),
          scriptedToolRunner(() => ({ exitCode: 0, stdout: "", stderr: "" })).layer,
        ),
      ),
    ),
  );

describe("classify stage", () => {
  it("GATE-04 keeps the path tier when no signal fires", async () => {
    const { result } = await run(sourceOf([edit("packages/cli/src/a.ts")]));

    expect(result).toMatchObject({ verdict: "pass", summary: { tier: 1, reasons: "none" } });
  });

  it("GATE-04 a signal raises the tier and names itself in the reasons", async () => {
    const { result } = await run(
      sourceOf([
        {
          path: "src/a.test.ts",
          change: "deleted",
          baseText: Option.some('it("x", () => {});'),
          headText: Option.none(),
        },
      ]),
    );

    expect(result).toMatchObject({ verdict: "pass", summary: { tier: 2 } });
    expect(JSON.stringify(result)).toContain("test-deletion");
  });

  it("fails with a diff-unreadable finding when the diff cannot be read", async () => {
    const { result } = await run({
      diff: () => Effect.fail(new DiffError({ base: "x", detail: "bad ref" })),
      revisions: () => Effect.fail(new DiffError({ base: "x", detail: "bad ref" })),
    });

    expect(result.verdict).toBe("fail");
  });

  it("GATE-04 inputs digest covers resolved SHAs and diff content", async () => {
    const digests = async (source: DiffSourceShape) => {
      const stage = classifyStage({ root: "/p", source, base: Option.none() });

      const { failure } = await Effect.runPromise(
        runStage({ ...stage, run: () => Effect.succeed(failing("x")) }, 0).pipe(
          Effect.provide(
            Layer.mergeAll(
              memoryFileSystem(files),
              scriptedToolRunner(() => ({ exitCode: 0, stdout: "", stderr: "" })).layer,
            ),
          ),
        ),
      );

      return Option.getOrUndefined(failure)?.repro.inputs;
    };

    const one = await digests(sourceOf([edit("a.ts", "x")]));

    expect(await digests(sourceOf([edit("a.ts", "x")]))).toEqual(one);
    expect(await digests(sourceOf([edit("a.ts", "x")], "h2"))).not.toEqual(one);
    expect(await digests(sourceOf([edit("a.ts", "y")]))).not.toEqual(one);
  });

  it("GATE-04 the tier is never below tierOf (property)", async () => {
    const project = await Effect.runPromise(
      loadProject("/p").pipe(Effect.provide(memoryFileSystem(files))),
    );

    const arbFile = fc.record({
      path: fc.constantFrom(
        "a.test.ts",
        "src/b.ts",
        "package.json",
        "packages/gate/x.ts",
        ".trellis/trellis.yaml",
      ),
      text: fc.string(),
    });

    await fc.assert(
      fc.asyncProperty(fc.array(arbFile, { maxLength: 4 }), async (picked) => {
        const diff = picked.map((one) => edit(one.path, one.text));
        const { result } = await run(sourceOf(diff));
        const floor = tierOf(
          diff.map((one) => one.path),
          project.constitution,
          project.features,
        );

        expect(result.verdict).toBe("pass");
        expect(Number(result.summary["tier"])).toBeGreaterThanOrEqual(floor);
      }),
      { numRuns: 50 },
    );
  });
});
