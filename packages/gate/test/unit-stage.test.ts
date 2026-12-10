import { Option } from "effect";
import { describe, expect, it } from "vitest";
import { parseVitest, ToolError, unitStage } from "../src/index.js";
import { runWithFakes } from "./stage-helpers.js";

const root = "/repo";
const esc = String.fromCharCode(27);

const files = {
  "/repo/package.json": '{"devDependencies":{"vitest":"5.1.2"}}',
  "/repo/pnpm-lock.yaml": "lock: 1",
  "/repo/pnpm-workspace.yaml": "packages:\n  - packages/*\n",
  "/repo/packages/a/package.json": '{"scripts":{"test":"vitest run"}}',
  "/repo/packages/b/package.json": '{"scripts":{"build":"tsc"}}',
};

/** Recorded from `vitest run --reporter=tap-flat` (paths and ANSI as vitest prints them). */
const recordedFail = [
  "TAP version 13",
  "1..2",
  "not ok 1 - checks/add.test.ts > adds two numbers # time=10.21ms",
  "    ---",
  "    error:",
  '        name: "AssertionError"',
  `        message: "expected 3 to be 4 // Object.is equality"`,
  '    at: "/repo/packages/a/checks/add.test.ts:5:21"',
  '    actual: "3"',
  '    expected: "4"',
  "    ...",
  "ok 2 - checks/add.test.ts > adds zero # time=0.55ms",
].join("\n");

const recordedPass = "TAP version 13\n1..1\nok 1 - x.test.ts > adds # time=2.86ms\n";

const run = (script: Parameters<typeof runWithFakes>[2]) =>
  runWithFakes(unitStage(root), files, script);

const failureOf = (outcome: Awaited<ReturnType<typeof run>>["outcome"]) =>
  Option.getOrUndefined(outcome.failure);

describe("unit stage origins", () => {
  it("counts tests per computed origin and still fails on a failing human test", async () => {
    const originOf = (file: string) => (file.startsWith("checks/") ? "human" : "implementer");
    const stdout = recordedFail.replace("ok 2 - checks/add", "ok 2 - other/add");
    const { outcome } = await runWithFakes(unitStage(root, originOf), files, () => ({
      exitCode: 1,
      stdout,
      stderr: "",
    }));

    expect(outcome.result.verdict).toBe("fail");
    expect(outcome.result.summary).toMatchObject({
      "origin.human.count": 1,
      "origin.human.passed": 0,
      "origin.implementer.count": 1,
      "origin.implementer.passed": 1,
    });
  });
});

describe("unit stage parsing", () => {
  it("turns a failed test into a repo-relative finding with no ANSI, path, stack or duration", async () => {
    const stdout = `${esc}[31m${recordedFail}${esc}[0m`;
    const { outcome, calls } = await run(() => ({ exitCode: 1, stdout, stderr: "" }));
    const failure = failureOf(outcome);

    expect(outcome.result.verdict).toBe("fail");
    expect(failure?.findings).toEqual([
      {
        message: "adds two numbers: AssertionError: expected 3 to be 4 // Object.is equality",
        file: "packages/a/checks/add.test.ts",
        line: 5,
        rule: "test-failed",
      },
    ]);
    expect(JSON.stringify(failure)).not.toMatch(/\/repo|\u001b|10\.21|time=/);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ tool: "vitest", cwd: "/repo/packages/a" });
    expect(calls[0]?.args).toContain("--reporter=tap-flat");
  });

  it("passes a clean report and counts tests and files", async () => {
    const { outcome } = await run(() => ({ exitCode: 0, stdout: recordedPass, stderr: "" }));

    expect(outcome.result).toEqual({
      verdict: "pass",
      summary: {
        tests: 1,
        files: 1,
        "origin.implementer.count": 1,
        "origin.implementer.passed": 1,
      },
    });
  });

  it("passes when one package has no test files but another ran tests", async () => {
    const two = { ...files, "/repo/packages/c/package.json": '{"scripts":{"test":"vitest run"}}' };

    const { outcome } = await runWithFakes(unitStage(root), two, (request) => ({
      exitCode: 0,
      stdout: request.cwd.endsWith("/c") ? "TAP version 13\n1..0\n" : recordedPass,
      stderr: "",
    }));

    expect(outcome.result).toEqual({
      verdict: "pass",
      summary: {
        tests: 1,
        files: 1,
        "origin.implementer.count": 1,
        "origin.implementer.passed": 1,
      },
    });
  });

  it("fails when no test ran in the whole repo, even with exit 0", async () => {
    const stdout = "TAP version 13\n1..0\n";
    const { outcome } = await run(() => ({ exitCode: 0, stdout, stderr: "" }));

    expect(outcome.result.verdict).toBe("fail");
    expect(failureOf(outcome)?.findings.map((f) => f.rule)).toEqual(["no-tests"]);
  });

  it("fails when no package has a test script", async () => {
    const none = { ...files, "/repo/packages/a/package.json": '{"scripts":{}}' };
    const { outcome, calls } = await runWithFakes(unitStage(root), none, () => ({
      exitCode: 0,
      stdout: recordedPass,
      stderr: "",
    }));

    expect(calls).toHaveLength(0);
    expect(failureOf(outcome)?.findings.map((f) => f.rule)).toEqual(["no-tests"]);
  });

  it("fails on a package.json that cannot be parsed instead of dropping the package", async () => {
    const broken = {
      ...files,
      "/repo/packages/c/package.json": "{nope",
      "/repo/packages/d/package.json": '{"scripts":{"test":1}}',
    };

    const { outcome } = await runWithFakes(unitStage(root), broken, () => ({
      exitCode: 0,
      stdout: recordedPass,
      stderr: "",
    }));

    expect(outcome.result.verdict).toBe("fail");
    expect(failureOf(outcome)?.findings.map((f) => [f.file, f.rule])).toEqual([
      ["packages/c/package.json", "workspace-error"],
      ["packages/d/package.json", "workspace-error"],
    ]);
  });

  it("fails on a workspace pattern it does not support", async () => {
    const odd = {
      ...files,
      "/repo/pnpm-workspace.yaml": "packages:\n  - packages/*\n  - 'a/*/b'\n",
    };
    const { outcome } = await runWithFakes(unitStage(root), odd, () => ({
      exitCode: 0,
      stdout: recordedPass,
      stderr: "",
    }));

    expect(failureOf(outcome)?.findings.map((f) => [f.file, f.rule])).toEqual([
      ["pnpm-workspace.yaml", "workspace-error"],
    ]);
  });

  it("supports exact, dir/*, dir/** and !negation patterns", async () => {
    const tree = {
      ...files,
      "/repo/pnpm-workspace.yaml":
        "packages:\n  - 'apps/web'\n  - \"tools/**\"\n  - packages/*\n  - '!packages/b'\n",
      "/repo/apps/web/package.json": '{"scripts":{"test":"vitest run"}}',
      "/repo/apps/other/package.json": '{"scripts":{"test":"vitest run"}}',
      "/repo/tools/x/y/package.json": '{"scripts":{"test":"vitest run"}}',
      "/repo/tools/x/node_modules/z/package.json": '{"scripts":{"test":"vitest run"}}',
    };

    const { outcome, calls } = await runWithFakes(unitStage(root), tree, () => ({
      exitCode: 0,
      stdout: recordedPass,
      stderr: "",
    }));

    expect(outcome.result.verdict).toBe("pass");
    expect(calls.map((call) => call.cwd).toSorted()).toEqual([
      "/repo/apps/web",
      "/repo/packages/a",
      "/repo/tools/x/y",
    ]);
  });

  it("fails an empty stdout even with exit 0", async () => {
    const { outcome } = await run(() => ({ exitCode: 0, stdout: "", stderr: "" }));

    expect(failureOf(outcome)?.findings.map((finding) => finding.rule)).toEqual(["tool-output"]);
  });

  it("fails a non-zero exit with no findings, with the last 20 stderr lines and no escapes", async () => {
    const stderr = Array.from(
      { length: 30 },
      (_, i) => `${esc}[31mline ${String(i)}${esc}[0m /repo/x`,
    ).join("\n");
    const { outcome } = await run(() => ({ exitCode: 1, stdout: "", stderr }));
    const findings = failureOf(outcome)?.findings ?? [];

    expect(findings).toHaveLength(1);
    expect(findings[0]?.rule).toBe("tool-exit");
    expect(findings[0]?.message).toContain("line 29");
    expect(findings[0]?.message).not.toContain("line 9 ");
    expect(findings[0]?.message).not.toMatch(/\u001b|\/repo/);
  });

  it("names the exit code when a failed tool printed nothing", async () => {
    const { outcome } = await run(() => ({ exitCode: 7, stdout: "", stderr: "" }));

    expect(failureOf(outcome)?.findings[0]?.message).toBe("vitest exited 7 with no findings");
  });

  it("treats garbage as unreadable on exit 0 and as an exit failure on non-zero", async () => {
    const zero = await run(() => ({ exitCode: 0, stdout: "{not tap", stderr: "" }));
    const one = await run(() => ({ exitCode: 1, stdout: "{not tap", stderr: "boom" }));

    expect(failureOf(zero.outcome)?.findings[0]?.rule).toBe("tool-output");
    expect(failureOf(one.outcome)?.findings[0]?.rule).toBe("tool-exit");
  });

  it("fails a zero exit that still reports a failed test", async () => {
    const { outcome } = await run(() => ({ exitCode: 0, stdout: recordedFail, stderr: "" }));

    expect(outcome.result.verdict).toBe("fail");
  });

  it("reports a test file that could not run, with the first message line", () => {
    const stdout = [
      "TAP version 13",
      "1..1",
      "not ok 1 - a.test.ts",
      "    ---",
      "    error:",
      '        name: "Error"',
      "        message: \"Cannot find module './x'",
      'imported from /repo/p/a.test.ts"',
      '    at: "/repo/p/a.test.ts:2:1"',
      "    ...",
    ].join("\n");

    expect(parseVitest(root, "p", stdout).findings).toEqual([
      {
        message: "Error: Cannot find module './x'",
        file: "p/a.test.ts",
        line: 2,
        rule: "suite-failed",
      },
    ]);
  });

  it("sorts findings by file, line, rule and message across packages", async () => {
    const two = { ...files, "/repo/packages/c/package.json": '{"scripts":{"test":"vitest run"}}' };
    const at = (pkg: string) => recordedFail.replace("packages/a", `packages/${pkg}`);
    const { outcome } = await runWithFakes(unitStage(root), two, (request) => ({
      exitCode: 1,
      stdout: at(request.cwd.endsWith("/c") ? "c" : "a"),
      stderr: "",
    }));

    expect(failureOf(outcome)?.findings.map((finding) => finding.file)).toEqual([
      "packages/a/checks/add.test.ts",
      "packages/c/checks/add.test.ts",
    ]);
  });
});

describe("unit stage tool errors", () => {
  it.each(["timeout", "missing"] as const)("a %s vitest is a tool-error failure", async (kind) => {
    const { outcome } = await run(
      () => new ToolError({ tool: "vitest", kind, detail: `vitest ${kind}` }),
    );

    expect(outcome.result.verdict).toBe("fail");
    expect(failureOf(outcome)?.findings[0]?.rule).toBe("tool-error");
  });
});

describe("unit stage inputs", () => {
  it("changes the inputs when a test file's origin changes", async () => {
    const inputs = async (originOf: (file: string) => "human" | "implementer") =>
      failureOf(
        (
          await runWithFakes(
            unitStage(root, originOf),
            { ...files, "/repo/packages/a/x.test.ts": "t" },
            () => ({
              exitCode: 1,
              stdout: "",
              stderr: "x",
            }),
          )
        ).outcome,
      )?.repro.inputs;

    const a = await inputs(() => "implementer");

    expect(await inputs(() => "implementer")).toEqual(a);
    expect(await inputs(() => "human")).not.toEqual(a);
  });

  it("digests the lockfile, vitest config and pinned version, and changes with each", async () => {
    const inputs = async (changed: Record<string, string>) =>
      failureOf(
        (
          await runWithFakes(unitStage(root), { ...files, ...changed }, () => ({
            exitCode: 1,
            stdout: "",
            stderr: "x",
          }))
        ).outcome,
      )?.repro.inputs;

    const base = await inputs({});

    expect(Object.keys(base ?? {})).toHaveLength(5);
    expect(await inputs({ "/repo/packages/a/vitest.config.ts": "x" })).not.toEqual(base);
    expect(
      await inputs({ "/repo/packages/a/package.json": '{"scripts":{"test":"vitest"}}' }),
    ).not.toEqual(base);
    expect(await inputs({})).toEqual(base);
    expect(await inputs({ "/repo/pnpm-lock.yaml": "lock: 2" })).not.toEqual(base);
    expect(await inputs({ "/repo/vitest.config.ts": "x" })).not.toEqual(base);
    expect(
      await inputs({ "/repo/package.json": '{"devDependencies":{"vitest":"5.2.0"}}' }),
    ).not.toEqual(base);
  });
});
