import { Option } from "effect";
import { describe, expect, it } from "vitest";
import { stagesRan } from "../src/index.js";
import { baseRun, execute, failing, stageOf } from "./helpers.js";

describe("GATE-03 failures follow declared order", () => {
  it("failures[0] is the first failing stage in declared order, with an exact rerun", async () => {
    const stages = [
      stageOf("unit", failing("unit broke"), 9),
      stageOf("static", failing("static broke"), 0),
      stageOf("classify"),
      stageOf("dst", failing("dst broke"), 3),
    ];
    const report = await execute(baseRun(stages, 42));

    expect(report.failures.map((failure) => failure.stage)).toEqual(["static", "unit", "dst"]);
    expect(report.failures[0]?.rerun).toBe("trellis gate --stage static --seed 42");
    expect(report.failures[0]?.repro.seed).toBe(42);
    expect(Object.values(report.results).filter((entry) => entry.verdict === "fail")).toHaveLength(
      3,
    );
  });

  it("marks unknown stages not-in-pipeline and filtered-out stages not-selected, with empty summaries", async () => {
    const stages = [stageOf("classify"), stageOf("static", failing("no"))];
    const report = await execute({ ...baseRun(stages), only: Option.some("classify") });

    expect(report.results.classify.verdict).toBe("pass");
    expect(report.results.static).toEqual({
      verdict: "skipped",
      skipped: "not-selected",
      summary: {},
    });
    expect(report.results.unit).toEqual({
      verdict: "skipped",
      skipped: "not-in-pipeline",
      summary: {},
    });
    expect(report.failures).toEqual([]);
    expect(stagesRan(report)).toBe(true);
  });

  it("an empty pipeline runs no stage", async () => {
    const report = await execute(baseRun([]));

    expect(stagesRan(report)).toBe(false);
  });
});
