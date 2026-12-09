import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { hashLocation } from "@trellis/rules";
import { Effect, FileSystem } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { commands, type Output, runCli } from "../src/index.js";
import { nodeFileSystem } from "../src/live/fs.js";

const RULE = "no-new-date";
const LINES = [
  "export const a = new Date();",
  "export const b = new Date(1);",
  "export const c = new Date(2);",
];

const baselineFor = (lines: ReadonlyArray<string>): string =>
  `${JSON.stringify(
    {
      version: 1,
      rule: RULE,
      count: lines.length,
      locations: lines.map((lineText) => ({
        file: "src/a.ts",
        hash: hashLocation({ rule: RULE, file: "src/a.ts", lineText, occurrence: 0 }),
      })),
    },
    null,
    2,
  )}\n`;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const put = (root: string, file: string, text: string): void => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};

/** A temp project with one ast-grep rule (`no-new-date`), its baseline and `src/a.ts`. */
const project = (): string => {
  const root = mkdtempSync(join(tmpdir(), "trellis-rebaseline-"));
  dirs.push(root);
  const rule = `rules/${RULE}`;
  put(
    root,
    `${rule}/rule.yaml`,
    [
      "version: 1",
      `id: ${RULE}`,
      "kind: api-ban",
      "engine: ast-grep",
      'scope: { include: ["src/**/*.ts"] }',
      "tier: 1",
      "message: message.md",
      "config: config.yaml",
      "baseline: baseline.json",
      "fixtures: { bad: fixtures/bad, good: fixtures/good }",
      "",
    ].join("\n"),
  );
  put(root, `${rule}/message.md`, "Do not call `new Date()`.\n");
  put(root, `${rule}/config.yaml`, "language: TypeScript\nrule:\n  pattern: new Date($$$ARGS)\n");
  put(root, `${rule}/fixtures/bad/a.ts`, "export const now = new Date();\n");
  put(root, `${rule}/fixtures/good/a.ts`, "export const n = 1;\n");
  put(root, `${rule}/baseline.json`, baselineFor(LINES));
  put(root, "src/a.ts", `${LINES.join("\n")}\n`);
  return root;
};

const rebaseline = (root: string, extra: ReadonlyArray<string> = []): Promise<Output> =>
  Effect.runPromise(
    runCli(commands, ["rules", "rebaseline", ...extra], { cwd: root }).pipe(
      Effect.provideService(FileSystem.FileSystem, nodeFileSystem),
    ),
  );

const baselinePath = (root: string): string => join(root, "rules", RULE, "baseline.json");

describe("trellis rules rebaseline", () => {
  it("shrinks the baseline when a violation is fixed, then is a no-op", async () => {
    const root = project();
    put(root, "src/a.ts", `${[...LINES.slice(0, 2), "export const c = 2;"].join("\n")}\n`);
    const first = await rebaseline(root);
    expect(first).toEqual({ exitCode: 0, stdout: `${RULE}: 3 → 2\n`, stderr: "" });
    expect(readFileSync(baselinePath(root), "utf8")).toBe(baselineFor(LINES.slice(0, 2)));
    const second = await rebaseline(root);
    expect(second.exitCode).toBe(0);
    expect(second.stdout).toBe("Nothing to rebaseline: 1 baseline(s) already match the code.\n");
    expect(readFileSync(baselinePath(root), "utf8")).toBe(baselineFor(LINES.slice(0, 2)));
  });

  it("is a no-op when nothing was fixed", async () => {
    const root = project();
    const before = readFileSync(baselinePath(root), "utf8");
    const out = await rebaseline(root);
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain("Nothing to rebaseline");
    expect(readFileSync(baselinePath(root), "utf8")).toBe(before);
  });

  it("refuses to grow a baseline, names the violation and writes nothing", async () => {
    const root = project();
    put(root, "src/a.ts", `${[...LINES, "export const d = new Date(3);"].join("\n")}\n`);
    const before = readFileSync(baselinePath(root), "utf8");
    const out = await rebaseline(root, ["--rules", "rules"]);
    expect(out.exitCode).toBe(1);
    expect(out.stdout).toContain("src/a.ts:4:18 no-new-date");
    expect(readFileSync(baselinePath(root), "utf8")).toBe(before);
    expect(await rebaseline(root, ["--rules", "rules"])).toEqual(out);
  });

  it("reports a broken rule package and exits 2", async () => {
    const root = project();
    put(root, `rules/${RULE}/baseline.json`, "{}\n");
    const out = await rebaseline(root);
    expect(out.exitCode).toBe(2);
    expect(out.stderr).not.toBe("");
  });
});
