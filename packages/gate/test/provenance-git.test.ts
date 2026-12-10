import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { lastChangeInConstitutionPr } from "../src/live/provenance-git.js";
import { scriptedToolRunner } from "../src/index.js";

const run = (log: string, show: string, logExit = 0) => {
  const fake = scriptedToolRunner((request) =>
    request.args[0] === "log"
      ? { exitCode: logExit, stdout: log, stderr: "" }
      : { exitCode: 0, stdout: show, stderr: "" },
  );

  return Effect.runPromise(
    lastChangeInConstitutionPr("/repo", "a.test.ts").pipe(Effect.provide(fake.layer)),
  ).then((value) => ({ value, calls: fake.calls }));
};

describe("lastChangeInConstitutionPr", () => {
  it("is true when the last commit touches the constitution", async () => {
    const { value, calls } = await run("abc\n", "a.test.ts\n.trellis/constitution.yaml\n");

    expect(value).toBe(true);
    expect(calls.map((call) => call.tool)).toEqual(["git", "git"]);
  });

  it("is false for an ordinary commit", async () => {
    expect((await run("abc\n", "a.test.ts\n")).value).toBe(false);
  });

  it("is false with no history or a failing git", async () => {
    expect((await run("", "")).value).toBe(false);
    expect((await run("abc", ".trellis/constitution.yaml", 128)).value).toBe(false);
  });
});
