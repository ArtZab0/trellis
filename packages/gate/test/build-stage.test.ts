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
const shown = (compilerOptions: object) => ({
  exitCode: 0,
  stdout: JSON.stringify({ compilerOptions }),
  stderr: "",
});

type Answer = Parameters<typeof runWithFakes>[2];

/** Answers `tsc --showConfig` with a plain config and every other request with `answer`. */
const withConfig =
  (answer: Answer): Answer =>
  (request) =>
    request.args.includes("--showConfig") ? shown({ strict: true }) : answer(request);

const run = (answer: Answer) => runWithFakes(buildStage(root), files, withConfig(answer));

const failureOf = (outcome: Awaited<ReturnType<typeof run>>["outcome"]) =>
  Option.getOrUndefined(outcome.failure);

describe("build stage", () => {
  it("builds each package with a build script into its own temp dir, never the tree", async () => {
    const { outcome, calls: all } = await run(() => clean);
    const calls = all.filter((call) => !call.args.includes("--showConfig"));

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
    expect(parseBuildTsc(root, "")).toEqual({ readable: true, findings: [] });
  });

  it("fails a non-zero exit with no diagnostics, using stdout when stderr is empty", async () => {
    const { outcome } = await run(() => ({ exitCode: 1, stdout: "something odd", stderr: "" }));
    const findings = failureOf(outcome)?.findings ?? [];

    expect(findings).toHaveLength(2);
    expect(findings.map((f) => f.rule)).toEqual(["tool-exit", "tool-exit"]);
    expect(findings[0]?.message).toBe("tsc exited 1 with no findings: something odd");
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
    const { outcome, calls } = await runWithFakes(
      buildStage(root),
      odd,
      withConfig(() => clean),
    );

    expect(calls.filter((call) => !call.args.includes("--showConfig"))).toHaveLength(1);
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
          await runWithFakes(
            buildStage(root),
            { ...files, ...changed },
            withConfig(() => ({ exitCode: 1, stdout: "", stderr: "x" })),
          )
        ).outcome,
      )?.repro.inputs;

    const base = await inputs({});

    expect(Object.keys(base ?? {})).toHaveLength(5);
    expect(
      await inputs({ "/repo/packages/a/package.json": script.replace("tsc", "tsc ") }),
    ).not.toEqual(base);
    expect(
      await inputs({ "/repo/packages/b/package.json": script.replace("tsc", "tsc ") }),
    ).not.toEqual(base);
    expect(await inputs({})).toEqual(base);
    expect(await inputs({ "/repo/pnpm-lock.yaml": "lock: 2" })).not.toEqual(base);
    expect(await inputs({ "/repo/packages/a/tsconfig.json": '{"include":["lib"]}' })).not.toEqual(
      base,
    );
    expect(
      await inputs({ "/repo/package.json": '{"devDependencies":{"typescript":"7.0.0"}}' }),
    ).not.toEqual(base);
  });

  it.each([
    ["declarationDir", { declarationDir: "../types" }],
    ["tsBuildInfoFile", { tsBuildInfoFile: "x.tsbuildinfo" }],
  ])("rejects a tsconfig that sets %s, since it would write the tree", async (name, options) => {
    const { outcome, calls } = await run(() => clean);
    const rejected = await runWithFakes(buildStage(root), files, (request) =>
      request.args.includes("--showConfig") ? shown(options) : clean,
    );

    expect(outcome.result.verdict).toBe("pass");
    expect(calls.filter((call) => call.tempDir === true)).toHaveLength(2);
    expect(rejected.calls.filter((call) => call.tempDir === true)).toHaveLength(0);
    expect(failureOf(rejected.outcome)?.findings.map((f) => [f.file, f.rule])).toEqual([
      ["packages/a/tsconfig.json", "unsupported-tsconfig"],
      ["packages/b/tsconfig.json", "unsupported-tsconfig"],
    ]);
    expect(failureOf(rejected.outcome)?.findings[0]?.message).toContain(name);
  });

  it("strips the ToolRunner temp dir from a TS5055-style message", async () => {
    const stdout =
      "error TS5055: Cannot write file '/tmp/trellis-gate-Ab3dEf/out/index.d.ts' because it would overwrite input file.\n" +
      "/var/folders/x/trellis-gate-Zz9/out/a.d.ts(1,1): error TS5055: Cannot write file '/var/folders/x/trellis-gate-Zz9/out/a.d.ts'.";
    const { outcome } = await run(() => ({ exitCode: 2, stdout, stderr: "" }));
    const findings = failureOf(outcome)?.findings ?? [];

    expect(findings.length).toBeGreaterThan(0);
    expect(JSON.stringify(findings)).not.toMatch(/trellis-gate|\/tmp|\/var\/folders/);
    expect(findings[0]?.message).toContain("'out/index.d.ts'");
  });

  it("fails on workspace problems instead of dropping the package", async () => {
    const broken = { ...files, "/repo/packages/b/package.json": "{not json" };
    const { outcome } = await runWithFakes(
      buildStage(root),
      broken,
      withConfig(() => clean),
    );

    expect(failureOf(outcome)?.findings.map((f) => [f.file, f.rule])).toEqual([
      ["packages/b/package.json", "workspace-error"],
    ]);
  });
});
