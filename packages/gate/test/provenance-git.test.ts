import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { lastChangeInConstitutionPr } from "../src/live/provenance-git.js";
import { scriptedToolRunner } from "../src/index.js";

const run = (log: string, changed: string, logExit = 0, dirty = "") => {
  const fake = scriptedToolRunner((request) => {
    const sub = request.args[0];

    if (sub === "status") return { exitCode: 0, stdout: dirty, stderr: "" };

    return sub === "log"
      ? { exitCode: logExit, stdout: log, stderr: "" }
      : { exitCode: 0, stdout: changed, stderr: "" };
  });

  return Effect.runPromise(
    lastChangeInConstitutionPr("/repo", "a.test.ts").pipe(Effect.provide(fake.layer)),
  ).then((value) => ({ value, calls: fake.calls }));
};

describe("lastChangeInConstitutionPr", () => {
  it("is true when the commit holds only constitution and test paths", async () => {
    const { value, calls } = await run("abc\n", "a.test.ts\n.trellis/constitution.yaml\n");

    expect(value).toBe(true);
    expect(calls.map((call) => call.args[0])).toEqual(["status", "log", "diff-tree"]);
    expect(calls[2]?.args).toContain("--first-parent");
  });

  it("is implementer for a mixed commit that also changes src code", async () => {
    const changed = "a.test.ts\n.trellis/constitution.yaml\nsrc/x.ts\n";

    expect((await run("abc\n", changed)).value).toBe(false);
  });

  it("is false for an ordinary or test-only commit", async () => {
    expect((await run("abc\n", "a.test.ts\n")).value).toBe(false);
  });

  it("is false when the file is dirty in the working tree", async () => {
    expect(
      (await run("abc\n", ".trellis/constitution.yaml\na.test.ts", 0, " M a.test.ts")).value,
    ).toBe(false);
  });

  it("is false with no history or a failing git", async () => {
    expect((await run("", "")).value).toBe(false);
    expect((await run("abc", ".trellis/constitution.yaml", 128)).value).toBe(false);
  });
});
