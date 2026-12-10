import { describe, expect, it } from "vitest";
import { staticStage } from "../src/index.js";
import { expectNoAbsolutePaths, fixtureRoot, runLive } from "./live-helpers.js";

const stage = (name: "pass" | "fail") => staticStage({ root: fixtureRoot(`static/${name}`) });

describe("static stage on fixtures (live tools)", () => {
  it("passes the pass fixture, identically twice", async () => {
    const first = await runLive(stage("pass"));
    const second = await runLive(stage("pass"));

    expect(first.results.static.verdict).toBe("pass");
    expect(first.failures).toEqual([]);
    expect(second.reproHash).toBe(first.reproHash);
  }, 120_000);

  it("fails the fail fixture with a type error, a lint error and a forbidden import", async () => {
    const report = await runLive(stage("fail"));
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
  }, 120_000);

  it("gives the same findings twice, with no absolute path, ANSI code or duration", async () => {
    const first = await runLive(stage("fail"));
    const second = await runLive(stage("fail"));
    const text = JSON.stringify(first.failures);

    expect(second.failures).toEqual(first.failures);
    expect(second.reproHash).toBe(first.reproHash);
    expect(text).not.toContain(fixtureRoot("static"));
    expectNoAbsolutePaths(text);
    expect(text).not.toContain(String.fromCharCode(27));
    expect(text).not.toMatch(/\d\s?ms\b/);
  }, 120_000);
});
