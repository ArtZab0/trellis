import { describe, expect, it } from "vitest";
import { type RuleReport, serializeReport } from "../src/index.js";

describe("RULES-02 ordering is code-unit order, not locale order", () => {
  it("sorts non-ASCII paths and messages by UTF-16 code unit", () => {
    const v = (file: string, message: string) => ({ rule: "r", file, line: 1, col: 1, message });

    const report: RuleReport = {
      rules: ["r"],
      covered: [{ rule: "r", files: ["é.ts", "z.ts", "ä.ts", "Z.ts"] }],
      violations: [v("é.ts", "b"), v("z.ts", "b"), v("ä.ts", "ö"), v("ä.ts", "z"), v("Z.ts", "b")],
    };

    // localeCompare would put ä < é < z; code units put z < ä < é.
    const sorted: RuleReport = {
      rules: ["r"],
      covered: [{ rule: "r", files: ["Z.ts", "z.ts", "ä.ts", "é.ts"] }],
      violations: [v("Z.ts", "b"), v("z.ts", "b"), v("ä.ts", "z"), v("ä.ts", "ö"), v("é.ts", "b")],
    };

    expect(serializeReport(report)).toBe(serializeReport(sorted));
    expect(serializeReport(report).indexOf('"z.ts"')).toBeLessThan(
      serializeReport(report).indexOf('"ä.ts"'),
    );
    expect(serializeReport(report).indexOf('"z"')).toBeLessThan(
      serializeReport(report).indexOf('"ö"'),
    );
  });
});
