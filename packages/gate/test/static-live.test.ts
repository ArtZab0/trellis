import { beforeAll, describe, expect, it } from "vitest";
import { staticStage } from "../src/index.js";
import { expectNoAbsolutePaths, fixtureRoot, runLive } from "./live-helpers.js";

const stage = (name: "pass" | "fail") => staticStage({ root: fixtureRoot(`static/${name}`) });

type Runs = ReadonlyArray<Awaited<ReturnType<typeof runLive>>>;

describe("static stage on fixtures (live tools)", () => {
  // The four live runs are independent, so they run once, together, and the tests share them.
  let passes: Runs = [];
  let fails: Runs = [];

  beforeAll(async () => {
    [passes, fails] = await Promise.all([
      Promise.all([runLive(stage("pass")), runLive(stage("pass"))]),
      Promise.all([runLive(stage("fail")), runLive(stage("fail"))]),
    ]);
  }, 120_000);

  it("passes the pass fixture, identically twice", () => {
    const [first, second] = passes;
    if (first === undefined || second === undefined) throw new Error("missing runs");

    expect(first.results.static.verdict).toBe("pass");
    expect(first.failures).toEqual([]);
    expect(second.reproHash).toBe(first.reproHash);
  });

  it("fails the fail fixture with a type error, a lint error and a forbidden import", () => {
    const report = fails[0];
    if (report === undefined) throw new Error("missing run");
    const findings = report.failures[0]?.findings ?? [];

    expect(report.results.static.verdict).toBe("fail");

    expect(findings).toEqual([
      {
        message: "Type 'string' is not assignable to type 'number'.",
        file: "src/index.ts",
        line: 3,
        rule: "TS2322",
      },
      {
        message: "'unused' is assigned a value but never used.",
        file: "src/index.ts",
        line: 5,
        rule: "@typescript-eslint/no-unused-vars",
      },
      {
        message: "src/ui/view.ts imports src/data/store.ts",
        file: "src/ui/view.ts",
        rule: "no-ui-to-data",
      },
    ]);
  });

  it("gives the same findings twice, with no absolute path, ANSI code or duration", () => {
    const [first, second] = fails;
    if (first === undefined || second === undefined) throw new Error("missing runs");
    const text = JSON.stringify(first.failures);

    expect(second.failures).toEqual(first.failures);
    expect(second.reproHash).toBe(first.reproHash);
    expect(text).not.toContain(fixtureRoot("static"));
    expectNoAbsolutePaths(text);
    expect(text).not.toContain(String.fromCharCode(27));
    expect(text).not.toMatch(/\d\s?ms\b/);
  });
});
