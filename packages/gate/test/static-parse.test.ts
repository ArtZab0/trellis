import { describe, expect, it } from "vitest";
import { parseDepcruise, parseEslint, parseTsc } from "../src/index.js";

const root = "/work/repo";
const esc = String.fromCharCode(27);

describe("parseTsc", () => {
  it("reads positioned and global errors and drops continuation lines", () => {
    const out = [
      "src/b.ts(3,14): error TS2322: Type 'string' is not assignable to type 'number'.",
      "  Type 'x' is not assignable.",
      "src/a.ts(10,2): error TS2304: Cannot find name 'foo' in /work/repo/src/a.ts.",
      "error TS5083: Cannot read file 'tsconfig.json'.",
    ].join("\n");

    expect(parseTsc(root, out).findings).toEqual([
      {
        message: "Type 'string' is not assignable to type 'number'.",
        file: "src/b.ts",
        line: 3,
        rule: "TS2322",
      },
      {
        message: "Cannot find name 'foo' in src/a.ts.",
        file: "src/a.ts",
        line: 10,
        rule: "TS2304",
      },
      { message: "Cannot read file 'tsconfig.json'.", rule: "TS5083" },
    ]);
  });

  it("makes absolute paths relative and strips ANSI codes", () => {
    const out = `/work/repo/src/a.ts(1,1): error TS1005: ${esc}[31mbad${esc}[0m.`;

    expect(parseTsc(root, out).findings).toEqual([
      { message: "bad.", file: "src/a.ts", line: 1, rule: "TS1005" },
    ]);
  });

  it("gives no findings for empty or garbage output", () => {
    expect(parseTsc(root, "").findings).toEqual([]);
    expect(parseTsc(root, "not tsc output\n{]").findings).toEqual([]);
  });
});

describe("parseEslint", () => {
  const json = JSON.stringify([
    { filePath: "/work/repo/src/ok.ts", messages: [] },
    {
      filePath: "/work/repo/src/a.ts",
      messages: [
        { ruleId: "no-unused-vars", severity: 2, message: "'x' is unused.", line: 5, column: 1 },
        { ruleId: null, severity: 2, message: "Parsing error: bad", line: 0 },
        { ruleId: "w", severity: 1, message: "careful" },
      ],
      errorCount: 2,
    },
  ]);

  it("turns every message, warnings included, into a repo-relative finding", () => {
    const parsed = parseEslint(root, json);

    expect(parsed.readable).toBe(true);
    expect(parsed.findings).toEqual([
      { message: "'x' is unused.", file: "src/a.ts", line: 5, rule: "no-unused-vars" },
      { message: "Parsing error: bad", file: "src/a.ts", line: 1 },
      { message: "careful", file: "src/a.ts", line: 1, rule: "w" },
    ]);
  });

  it("reads an empty list as clean", () => {
    expect(parseEslint(root, "[]")).toEqual({ findings: [], readable: true });
  });

  it.each(["", "garbage", '{"a":1}', "[1,2]"])("marks %j unreadable", (text) => {
    expect(parseEslint(root, text)).toEqual({ findings: [], readable: false });
  });
});

describe("parseDepcruise", () => {
  const violation = (severity: string, name: string) => ({
    type: "dependency",
    from: "src/ui/view.ts",
    to: "src/data/store.ts",
    rule: { severity, name },
  });

  const json = (violations: ReadonlyArray<unknown>) =>
    JSON.stringify({ modules: [], summary: { violations, error: 1 } });

  it("keeps error and warn violations and drops info and ignore", () => {
    const parsed = parseDepcruise(
      root,
      json([
        violation("error", "a"),
        violation("warn", "b"),
        violation("info", "c"),
        violation("ignore", "d"),
      ]),
    );

    expect(parsed.readable).toBe(true);
    expect(parsed.findings).toEqual([
      { message: "src/ui/view.ts imports src/data/store.ts", file: "src/ui/view.ts", rule: "a" },
      { message: "src/ui/view.ts imports src/data/store.ts", file: "src/ui/view.ts", rule: "b" },
    ]);
  });

  it("reads no violations as clean", () => {
    expect(parseDepcruise(root, json([]))).toEqual({ findings: [], readable: true });
  });

  it.each(["", "garbage", "[]", '{"summary":{}}'])("marks %j unreadable", (text) => {
    expect(parseDepcruise(root, text)).toEqual({ findings: [], readable: false });
  });
});
