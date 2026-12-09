import { fileURLToPath } from "node:url";
import { join } from "node:path";
import type { RulePackage } from "@trellis/schema";
import { Effect, Option, Path } from "effect";
import { describe, expect, it } from "vitest";
import {
  type Engine,
  EngineError,
  Engines,
  type LoadedRule,
  testRule,
  type Violation,
} from "../src/index.js";

const dir = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures/valid/no-throw");

const pkg: RulePackage = {
  version: 1,
  id: "no-throw",
  kind: "api-ban",
  engine: "eslint",
  scope: { include: ["src/**/*.ts"] },
  tier: 1,
  message: "message.md",
  fixtures: { bad: "fixtures/bad", good: "fixtures/good" },
};

const loaded: LoadedRule = {
  dir,
  pkg,
  message: { headline: "Headline.", fix: "do the fix.", body: "" },
  configText: Option.none(),
  baseline: Option.none(),
  fixtures: {
    bad: ["fixtures/bad/a.ts", "fixtures/bad/nested/b.ts"],
    good: ["fixtures/good/a.ts"],
  },
};

const violation = (rel: string, rule = "no-throw"): Violation => ({
  rule,
  file: `${dir}/${rel}`,
  line: 1,
  col: 1,
  message: "no",
});

/** A fake engine that reports exactly the scripted violations. */
const fake = (script: ReadonlyArray<Violation>): Engine => ({
  id: "eslint",
  decodeConfig: () => Effect.void,
  run: () => Effect.succeed(script),
});

const run = (engines: ReadonlyArray<Engine>, rule: LoadedRule = loaded) =>
  Effect.runPromise(
    testRule(rule).pipe(
      Effect.provideService(Engines, new Map(engines.map((e) => [e.id, e]))),
      Effect.provide(Path.layer),
      Effect.result,
    ),
  );

describe("testRule", () => {
  it("passes when every bad file fires and every good file is silent", async () => {
    const r = await run([
      fake([violation("fixtures/bad/a.ts"), violation("fixtures/bad/nested/b.ts")]),
    ]);

    expect(r._tag).toBe("Success");

    if (r._tag === "Success")
      expect(r.success).toEqual({ rule: "no-throw", passed: true, failures: [] });
  });

  it("reports each bad file that stayed silent", async () => {
    const r = await run([fake([violation("fixtures/bad/a.ts")])]);

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.passed).toBe(false);
    expect(r.success.failures).toEqual([
      { file: "fixtures/bad/nested/b.ts", expected: "violation", violations: [] },
    ]);
  });

  it("reports each good file that fired, with the violations seen", async () => {
    const good = violation("fixtures/good/a.ts");

    const r = await run([
      fake([violation("fixtures/bad/a.ts"), violation("fixtures/bad/nested/b.ts"), good]),
    ]);

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.failures).toEqual([
      {
        file: "fixtures/good/a.ts",
        expected: "no-violation",
        violations: [{ ...good, message: "Headline. (no) Fix: do the fix." }],
      },
    ]);
  });

  it("reports every offending file at once", async () => {
    const r = await run([fake([violation("fixtures/good/a.ts")])]);

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.failures.map((f) => f.file)).toEqual([
      "fixtures/bad/a.ts",
      "fixtures/bad/nested/b.ts",
      "fixtures/good/a.ts",
    ]);
  });

  it("ignores violations of other rules", async () => {
    const r = await run([
      fake([
        violation("fixtures/bad/a.ts"),
        violation("fixtures/bad/nested/b.ts"),
        violation("fixtures/good/a.ts", "other-rule"),
      ]),
    ]);

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.passed).toBe(true);
  });

  it("passes the rule and absolute fixture paths to the engine", async () => {
    const calls: Array<{ rules: ReadonlyArray<LoadedRule>; files: ReadonlyArray<string> }> = [];

    const spy: Engine = {
      id: "eslint",
      decodeConfig: () => Effect.void,
      run: (rules, files) => {
        calls.push({ rules, files });

        return Effect.succeed([]);
      },
    };

    await run([spy]);
    expect(calls).toEqual([
      {
        rules: [loaded],
        files: [
          `${dir}/fixtures/bad/a.ts`,
          `${dir}/fixtures/bad/nested/b.ts`,
          `${dir}/fixtures/good/a.ts`,
        ],
      },
    ]);
  });

  it("surfaces an EngineError as a typed failure", async () => {
    const boom: Engine = {
      id: "eslint",
      decodeConfig: () => Effect.void,
      run: () => Effect.fail(new EngineError({ engine: "eslint", message: "crashed" })),
    };

    const r = await run([boom]);
    expect(r._tag).toBe("Failure");

    if (r._tag === "Failure") expect(r.failure).toBeInstanceOf(EngineError);
  });

  it("fails with EngineNotRegistered when the engine is unknown", async () => {
    const r = await run([]);
    expect(r._tag).toBe("Failure");

    if (r._tag === "Failure") {
      expect(r.failure._tag).toBe("EngineNotRegistered");
      expect(r.failure.message).toContain("eslint");
    }
  });

  it("matches violations reported with equivalent non-normalized paths", async () => {
    const odd = (rel: string): Violation => ({ ...violation(rel), file: `${dir}//./${rel}` });

    const r = await run([
      fake([odd("fixtures/bad/a.ts"), odd("fixtures/bad/nested/b.ts"), odd("fixtures/good/a.ts")]),
    ]);

    expect(r._tag).toBe("Success");

    if (r._tag !== "Success") return;
    expect(r.success.failures.map((f) => f.file)).toEqual(["fixtures/good/a.ts"]);
  });

  it("fails with EngineError when a violation names a file that was not an input", async () => {
    const r = await run([fake([violation("fixtures/bad/a.ts"), violation("fixtures/other.ts")])]);
    expect(r._tag).toBe("Failure");

    if (r._tag !== "Failure") return;
    expect(r.failure).toBeInstanceOf(EngineError);
  });
});
