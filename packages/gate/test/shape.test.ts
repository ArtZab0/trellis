import { Schema } from "effect";
import { GateReport } from "@trellis/schema";
import { describe, expect, it } from "vitest";
import { stripControl } from "../src/index.js";
import { baseRun, execute, failing, stageOf } from "./helpers.js";

describe("ADR-0017 failure shaping", () => {
  it("caps findings at 50 and counts the rest in truncated (120 findings seen: 50 kept, 70 truncated)", async () => {
    const report = await execute(baseRun([stageOf("unit", failing("many", 120))]));
    const failure = report.failures[0];

    expect(failure?.findings).toHaveLength(50);
    expect(failure?.truncated).toBe(70);
  });

  it("keeps exactly 50 findings without truncation", async () => {
    const report = await execute(baseRun([stageOf("unit", failing("edge", 50))]));

    expect(report.failures[0]?.findings).toHaveLength(50);
    expect(report.failures[0]?.truncated).toBe(0);
  });

  it("limits what to 200 characters and strips control characters from every message", async () => {
    const result = {
      ...failing(`bad\u0000${"x".repeat(400)}`),
      findings: [
        {
          message: "line1\nline2\u001b[31m\u0007",
          file: "a\tb.ts",
          rule: "r\u0000",
          fix: "\u007f",
        },
      ],
    };
    const report = await execute(baseRun([stageOf("unit", result)]));
    const failure = report.failures[0];

    expect(failure?.what).toHaveLength(200);
    expect(failure?.what.startsWith("badxxx")).toBe(true);
    expect(failure?.findings[0]).toEqual({
      message: "line1line2[31m",
      file: "ab.ts",
      rule: "r",
      fix: "(no printable text)",
    });
  });

  it("stripControl keeps printable text and unicode", () => {
    expect(stripControl("héllo wörld ✓")).toBe("héllo wörld ✓");
  });

  it("the report decodes with GateReport and carries the unmeasured fields", async () => {
    const report = await execute(baseRun([stageOf("unit"), stageOf("static", failing("x"))]));

    expect(Schema.decodeUnknownSync(GateReport)(report)).toEqual(report);
    expect(report.bounds.propertySeeds).toEqual([]);
    expect(report.checks.independentShare).toBe(0);
    expect(report.checks.byOrigin.implementer).toEqual({ count: 0, passed: 0 });
  });

  it("caps what at 200 UTF-16 units without splitting a surrogate pair (150 emoji end to end)", async () => {
    const report = await execute(baseRun([stageOf("unit", failing("😀".repeat(150)))]));
    const what = report.failures[0]?.what ?? "";

    expect(what).toBe("😀".repeat(100));
    expect(what.length).toBeLessThanOrEqual(200);
    expect(Array.from(what).every((char) => char === "😀")).toBe(true);
  });

  it("keeps a BMP character that ends exactly at 200 units after an astral prefix", async () => {
    const report = await execute(baseRun([stageOf("unit", failing(`${"😀".repeat(99)}ab!`))]));

    expect(report.failures[0]?.what).toBe(`${"😀".repeat(99)}ab`);
  });
});
