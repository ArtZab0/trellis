import { Effect, Exit, Schema } from "effect";
import fc from "fast-check";
import { GateReport, StageName } from "@trellis/schema";
import { describe, expect, it } from "vitest";
import { issue } from "../src/index.js";
import { baseReport, withResults } from "./fixture.js";

const run = (report: GateReport) => Effect.runPromiseExit(issue(report));

describe("issue", () => {
  it("fixture report is a valid GateReport", () => {
    expect(() => Schema.decodeUnknownSync(GateReport)(baseReport)).not.toThrow();
  });

  it("copies subject, inputs, reproHash and drops failures", async () => {
    const exit = await run(baseReport);

    expect(Exit.isSuccess(exit)).toBe(true);
    if (Exit.isSuccess(exit)) {
      expect(exit.value.subject).toEqual(baseReport.subject);
      expect(exit.value.inputs).toEqual(baseReport.inputs);
      expect(exit.value.reproHash).toBe(baseReport.reproHash);
      expect("failures" in exit.value).toBe(false);
    }
  });

  it("rejects a report with a failing stage", async () => {
    const exit = await run(withResults({ unit: { verdict: "fail", summary: {} } }, ["unit"]));

    expect(Exit.isFailure(exit)).toBe(true);
  });

  it("rejects a report where every stage is skipped", async () => {
    const skipped = Object.fromEntries(
      StageName.literals.map((name) => [
        name,
        { verdict: "skipped", skipped: "not-in-pipeline", summary: {} },
      ]),
    );

    expect(Exit.isFailure(await run(withResults(skipped, [])))).toBe(true);
  });

  it("property: issues iff no stage failed or was not selected, and at least one passed", async () => {
    const verdict = fc.constantFrom("pass", "fail", "in-pipeline-skip", "not-selected");

    await fc.assert(
      fc.asyncProperty(fc.array(verdict, { minLength: 1, maxLength: 12 }), async (verdicts) => {
        const entries = StageName.literals.map((name, index) => {
          const kind = verdicts[index % verdicts.length] ?? "pass";
          const result =
            kind === "pass" || kind === "fail"
              ? { verdict: kind, summary: {} }
              : {
                  verdict: "skipped",
                  skipped: kind === "not-selected" ? "not-selected" : "not-in-pipeline",
                  summary: {},
                };

          return [name, result] as const;
        });
        const failed = entries.flatMap(([name, r]) => (r.verdict === "fail" ? [name] : []));
        const results = Object.fromEntries(entries);
        const exit = await run(withResults(results, failed));
        const kinds = entries.map(([, r]) => (r.verdict === "skipped" ? r.skipped : r.verdict));
        const expected =
          kinds.includes("pass") && kinds.every((k) => k === "pass" || k === "not-in-pipeline");

        expect(Exit.isSuccess(exit)).toBe(expected);
      }),
    );
  });
});
