import { Option } from "effect";
import { describe, expect, it } from "vitest";
import { buildStage, ToolError } from "../src/index.js";
import { parseBuildTsc } from "../src/stages/build.js";
import { runWithFakes } from "./stage-helpers.js";

const root = "/repo";
const esc = String.fromCharCode(27);
const script = '{"scripts":{"build":"tsc -p tsconfig.json"}}';

const files = {
  "/repo/package.json": '{"devDependencies":{"typescript":"6.0.3"}}',
  "/repo/pnpm-lock.yaml": "lock: 1",
  "/repo/tsconfig.base.json": "{}",
  "/repo/pnpm-workspace.yaml": "packages:\n  - packages/*\n",
  "/repo/packages/a/package.json": script,
  "/repo/packages/a/tsconfig.json": '{"include":["src"]}',
  "/repo/packages/b/package.json": script,
  "/repo/packages/b/tsconfig.json": '{"include":["src"]}',
  "/repo/packages/c/package.json": '{"scripts":{"test":"vitest run"}}',
};

const clean = { exitCode: 0, stdout: "", stderr: "" };
const run = (answer: Parameters<typeof runWithFakes>[2]) =>
  runWithFakes(buildStage(root), files, answer);

const failureOf = (outcome: Awaited<ReturnType<typeof run>>["outcome"]) =>
  Option.getOrUndefined(outcome.failure);

describe("build stage", () => {
  it("builds each package with a build script into its own temp dir, never the tree", async () => {
    const { outcome, calls } = await run(() => clean);

    expect(outcome.result).toEqual({ verdict: "pass", summary: { packages: 2 } });
    expect(calls.map((call) => call.args[1])).toEqual([
      "packages/a/tsconfig.json",
      "packages/b/tsconfig.json",
    ]);

    for (const call of calls) {
      expect(call).toMatchObject({ tool: "tsc", cwd: "/repo", tempDir: true });
      expect(call.args.slice(-2)).toEqual(["--outDir", "{tempDir}/out"]);
    }
  });

  it("turns tsc diagnostics into sorted repo-relative findings", async () => {
    const stdout = [
      `${esc}[31mpackages/b/src/y.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.${esc}[0m`,
      "  continuation line",
      "error TS5023: Unknown compiler option 'zzz'.",
    ].join("\n");
    const { outcome } = await run((request) =>
      request.args[1]?.includes("/b/") === true
        ? { exitCode: 2, stdout, stderr: "" }
        : {
            exitCode: 2,
            stdout: "packages/a/src/x.ts(9,1): error TS2304: Cannot find name 'q'.",
            stderr: "",
          },
    );

    expect(failureOf(outcome)?.findings.map((f) => [f.file, f.line, f.rule])).toEqual([
      [undefined, undefined, "TS5023"],
      ["packages/a/src/x.ts", 9, "TS2304"],
      ["packages/b/src/y.ts", 3, "TS2322"],
    ]);
  });

  it("parses diagnostics with absolute paths and strips the project root", () => {
    const parsed = parseBuildTsc(root, "/repo/src/a.ts(1,2): error TS1005: ';' expected.\n");

    expect(parsed.findings).toEqual([
      { message: "';' expected.", file: "src/a.ts", line: 1, rule: "TS1005" },
    ]);
  });

  it("passes empty output with exit 0", () => {
    expect(parseBuildTsc(root, "")).toEqual({ parsed: true, findings: [] });
  });

  it("fails a non-zero exit with no diagnostics, using stdout when stderr is empty", async () => {
    const { outcome } = await run(() => ({ exitCode: 1, stdout: "something odd", stderr: "" }));
    const findings = failureOf(outcome)?.findings ?? [];

    expect(findings).toHaveLength(2);
    expect(findings.map((f) => f.rule)).toEqual(["tsc-exit", "tsc-exit"]);
    expect(findings[0]?.message).toBe("something odd");
  });

  it("fails on garbage output with a non-zero exit and passes garbage with exit 0", async () => {
    const bad = await run(() => ({ exitCode: 2, stdout: "\u0000garbage", stderr: "" }));
    const odd = await run(() => ({ exitCode: 0, stdout: "garbage", stderr: "" }));

    expect(bad.outcome.result.verdict).toBe("fail");
    expect(odd.outcome.result.verdict).toBe("pass");
  });

  it("fails a zero exit that still printed diagnostics", async () => {
    const stdout = "packages/a/src/x.ts(1,1): error TS1: bad";
    const { outcome } = await run(() => ({ exitCode: 0, stdout, stderr: "" }));

    expect(outcome.result.verdict).toBe("fail");
  });

  it("refuses a build script it cannot redirect", async () => {
    const odd = {
      ...files,
      "/repo/packages/b/package.json": '{"scripts":{"build":"node build.js"}}',
    };
    const { outcome, calls } = await runWithFakes(buildStage(root), odd, () => clean);

    expect(calls).toHaveLength(1);
    expect(failureOf(outcome)?.findings).toEqual([
      {
        message: 'build script is not "tsc -p tsconfig.json"; the gate builds only that',
        file: "packages/b/package.json",
        rule: "unsupported-build-script",
      },
    ]);
  });

  it.each(["timeout", "missing"] as const)("a %s tsc is a tool-error failure", async (kind) => {
    const { outcome } = await run(
      () => new ToolError({ tool: "tsc", kind, detail: `tsc ${kind}` }),
    );

    expect(failureOf(outcome)?.findings[0]?.rule).toBe("tool-error");
  });

  it("inputs change with the lockfile, a package tsconfig and the typescript version", async () => {
    const inputs = async (changed: Record<string, string>) =>
      failureOf(
        (
          await runWithFakes(buildStage(root), { ...files, ...changed }, () => ({
            exitCode: 1,
            stdout: "",
            stderr: "x",
          }))
        ).outcome,
      )?.repro.inputs;

    const base = await inputs({});

    expect(Object.keys(base ?? {})).toHaveLength(5);
    expect(await inputs({})).toEqual(base);
    expect(await inputs({ "/repo/pnpm-lock.yaml": "lock: 2" })).not.toEqual(base);
    expect(await inputs({ "/repo/packages/a/tsconfig.json": '{"include":["lib"]}' })).not.toEqual(
      base,
    );
    expect(
      await inputs({ "/repo/package.json": '{"devDependencies":{"typescript":"7.0.0"}}' }),
    ).not.toEqual(base);
  });
});
