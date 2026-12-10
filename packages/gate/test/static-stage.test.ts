import { Effect, FileSystem, Layer } from "effect";
import { describe, expect, it } from "vitest";
import {
  runGate,
  scriptedToolRunner,
  type Scripted,
  staticStage,
  ToolError,
  type ToolRequest,
} from "../src/index.js";
import { baseRun } from "./helpers.js";

const root = "/work/repo";
const ok = { exitCode: 0, stdout: "", stderr: "" };
const eslintClean = { exitCode: 0, stdout: "[]", stderr: "" };
const depcruiseClean = { exitCode: 0, stdout: '{"summary":{"violations":[]}}', stderr: "" };

const clean = (request: ToolRequest): Scripted =>
  request.tool === "tsc" ? ok : request.tool === "eslint" ? eslintClean : depcruiseClean;

const gate = async (script: (request: ToolRequest) => Scripted) => {
  const fake = scriptedToolRunner(script);

  const layer = Layer.mergeAll(
    Layer.succeed(FileSystem.FileSystem, FileSystem.makeNoop({})),
    fake.layer,
  );

  const report = await Effect.runPromise(
    runGate(baseRun([staticStage({ root })])).pipe(Effect.provide(layer)),
  );

  return { report, calls: fake.calls, failure: report.failures[0] };
};

describe("static stage", () => {
  it("passes when all three tools are clean, and runs each once with its pinned name", async () => {
    const { report, calls } = await gate(clean);

    expect(report.results.static).toEqual({
      verdict: "pass",
      summary: { tsc: 0, eslint: 0, depcruise: 0 },
    });
    expect(calls.map((c) => c.tool)).toEqual(["tsc", "eslint", "depcruise"]);
    expect(calls.every((c) => c.cwd === root)).toBe(true);
    expect(calls[0]?.args).toEqual(["--noEmit", "--pretty", "false", "-p", "tsconfig.json"]);
    expect(calls[1]?.args).toEqual(["-f", "json", "."]);
  });

  it("runs eslint once per lint project, in that directory with its own paths", async () => {
    const fake = scriptedToolRunner(clean);
    const layer = Layer.mergeAll(
      Layer.succeed(FileSystem.FileSystem, FileSystem.makeNoop({})),
      fake.layer,
    );
    const lintProjects = [
      { dir: "packages/a", paths: ["src", "test"] },
      { dir: "packages/b", paths: ["src"] },
    ];

    await Effect.runPromise(
      runGate(baseRun([staticStage({ root, lintProjects })])).pipe(Effect.provide(layer)),
    );

    expect(
      fake.calls.filter((c) => c.tool === "eslint").map((c) => [c.cwd, c.args.slice(2)]),
    ).toEqual([
      [`${root}/packages/a`, ["src", "test"]],
      [`${root}/packages/b`, ["src"]],
    ]);
  });

  it("runs tsc once per configured project", async () => {
    const fake = scriptedToolRunner(clean);
    const layer = Layer.mergeAll(
      Layer.succeed(FileSystem.FileSystem, FileSystem.makeNoop({})),
      fake.layer,
    );
    const stage = staticStage({ root, tsconfigs: ["a/tsconfig.json", "b/tsconfig.json"] });

    await Effect.runPromise(runGate(baseRun([stage])).pipe(Effect.provide(layer)));

    expect(fake.calls.filter((c) => c.tool === "tsc").map((c) => c.args.at(-1))).toEqual([
      "a/tsconfig.json",
      "b/tsconfig.json",
    ]);
  });

  it("fails with sorted findings from all tools, with no absolute path or ANSI code", async () => {
    const esc = String.fromCharCode(27);
    const eslint = JSON.stringify([
      {
        filePath: `${root}/src/a.ts`,
        messages: [{ ruleId: "no-unused-vars", message: "unused", line: 2 }],
      },
    ]);
    const dep = JSON.stringify({
      summary: {
        violations: [
          { from: "src/ui/v.ts", to: "src/data/s.ts", rule: { name: "no-ui", severity: "error" } },
        ],
      },
    });

    const { report, failure } = await gate((r) =>
      r.tool === "tsc"
        ? {
            exitCode: 2,
            stdout: `${root}/src/b.ts(1,1): error TS2322: ${esc}[31mbad${esc}[0m ${root}/x`,
            stderr: "",
          }
        : r.tool === "eslint"
          ? { exitCode: 1, stdout: eslint, stderr: "" }
          : { exitCode: 0, stdout: dep, stderr: "" },
    );

    expect(report.results.static.verdict).toBe("fail");
    expect(report.results.static.summary).toEqual({ tsc: 1, eslint: 1, depcruise: 1 });
    expect(failure?.findings.map((f) => `${f.file ?? ""}:${f.rule ?? ""}`)).toEqual([
      "src/a.ts:no-unused-vars",
      "src/b.ts:TS2322",
      "src/ui/v.ts:no-ui",
    ]);
    expect(JSON.stringify(report.failures)).not.toContain(root);
    expect(JSON.stringify(report.failures)).not.toContain("[31m");
  });

  it("fails a non-zero exit with no findings, holding the last 20 stderr lines", async () => {
    const stderr = Array.from({ length: 30 }, (_, i) => `line ${String(i)}`).join("\n");
    const { failure } = await gate((r) =>
      r.tool === "eslint" ? { exitCode: 2, stdout: "", stderr } : clean(r),
    );

    expect(failure?.findings).toHaveLength(1);
    expect(failure?.findings[0]?.rule).toBe("tool-exit");
    expect(failure?.findings[0]?.message).toContain("line 29");
    expect(failure?.findings[0]?.message).toContain("line 10");
    expect(failure?.findings[0]?.message).not.toContain("line 9 ");
  });

  it("fails an exit 0 that reports findings", async () => {
    const { report } = await gate((r) =>
      r.tool === "tsc" ? { exitCode: 0, stdout: "a.ts(1,1): error TS1: x", stderr: "" } : clean(r),
    );

    expect(report.results.static.verdict).toBe("fail");
  });

  it("fails garbage JSON, with exit 0 or not", async () => {
    const zero = await gate((r) =>
      r.tool === "depcruise" ? { exitCode: 0, stdout: "<<garbage>>", stderr: "" } : clean(r),
    );
    const nonzero = await gate((r) =>
      r.tool === "eslint" ? { exitCode: 1, stdout: "<<garbage>>", stderr: "" } : clean(r),
    );

    expect(zero.failure?.findings[0]?.rule).toBe("tool-output");
    expect(nonzero.failure?.findings[0]?.rule).toBe("tool-exit");
    expect(nonzero.failure?.findings[0]?.message).toContain("<<garbage>>");
  });

  it.each(["missing", "timeout"] as const)("a %s tool is a tool-error failure", async (kind) => {
    const { failure } = await gate((r) =>
      r.tool === "eslint"
        ? new ToolError({ tool: "eslint", kind, detail: `eslint ${kind}` })
        : clean(r),
    );

    expect(failure?.stage).toBe("static");
    expect(failure?.findings[0]?.rule).toBe("tool-error");
  });

  it("digests the lockfile, package.json and configs as inputs", async () => {
    const { failure } = await gate(() => ({ exitCode: 1, stdout: "", stderr: "x" }));

    expect(Object.keys(failure?.repro.inputs ?? {})).toHaveLength(1);
  });
});
