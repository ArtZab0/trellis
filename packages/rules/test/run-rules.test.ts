import type { RulePackage } from "@trellis/schema";
import { Effect, Option, Path } from "effect";
import { describe, expect, it } from "vitest";
import {
  type Engine,
  EngineError,
  Engines,
  type LoadedRule,
  runRules,
  serializeReport,
  type Violation,
} from "../src/index.js";

const pkg = (id: string, engine = "eslint"): RulePackage => ({
  version: 1,
  id,
  kind: "api-ban",
  engine: engine === "eslint" ? "eslint" : "trellis",
  scope: { include: ["**/*.ts"] },
  tier: 1,
  message: "message.md",
  fixtures: { bad: "fixtures/bad", good: "fixtures/good" },
});

const loaded = (
  id: string,
  engine = "eslint",
  scope: RulePackage["scope"] = { include: ["**/*.ts"] },
): LoadedRule => ({
  dir: `/rules/${id}`,
  pkg: { ...pkg(id, engine), scope },
  message: { headline: "Headline.", fix: "do the fix.", body: "" },
  configText: Option.none(),
  baseline: Option.none(),
  fixtures: { bad: [], good: [] },
});

const files = ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts"];

/** Reports every rule on every file, twice per file at different positions, in input order. */
const fake = (id: string, calls: string[] = []): Engine => ({
  id,
  decodeConfig: () => Effect.void,
  run: (rules, input) => {
    calls.push(`${id}:${rules.map((r) => r.pkg.id).join(",")}:${input.join(",")}`);

    const out: Violation[] = input.flatMap((file) =>
      rules.flatMap((r) => [
        { rule: r.pkg.id, file, line: 3, col: 2, message: "b" },
        { rule: r.pkg.id, file, line: 1, col: 9, message: "a", fix: "do it" },
      ]),
    );

    return Effect.succeed(out);
  },
});

const run = (
  engines: ReadonlyArray<Engine>,
  rules: ReadonlyArray<LoadedRule>,
  input: ReadonlyArray<string>,
  root = "/repo",
) =>
  Effect.runPromise(
    runRules(rules, input, { root }).pipe(
      Effect.provideService(Engines, new Map(engines.map((e) => [e.id, e]))),
      Effect.provide(Path.layer),
      Effect.result,
    ),
  );

/** Deterministic Fisher-Yates with a fixed LCG, so the test itself uses no randomness. */
const shuffled = <A>(xs: ReadonlyArray<A>, seed: number): A[] => {
  const out = [...xs];
  let state = seed;

  for (let i = out.length - 1; i > 0; i--) {
    state = (state * 1103515245 + 12345) % 2147483648;
    const j = state % (i + 1);
    const tmp = out[i];
    const other = out[j];

    if (tmp !== undefined && other !== undefined) {
      out[i] = other;
      out[j] = tmp;
    }
  }

  return out;
};

describe("runRules", () => {
  it("RULES-02 gives byte-identical report JSON across 5 runs with shuffled files and rules", async () => {
    const rules = [loaded("no-throw"), loaded("no-any"), loaded("max-lines", "trellis")];
    const outputs: string[] = [];

    for (let i = 0; i < 5; i++) {
      const r = await run(
        [fake("eslint"), fake("trellis")],
        shuffled(rules, i + 1),
        shuffled(files, i + 7),
      );

      if (r._tag !== "Success") throw new Error("expected success");
      outputs.push(serializeReport(r.success));
    }

    expect(new Set(outputs).size).toBe(1);
  });

  it("covered lists, per rule sorted, the in-scope files the engine was given", async () => {
    const rules = [
      loaded("zeta", "eslint", { include: ["src/a.ts", "src/c.ts"] }),
      loaded("alpha", "eslint", { include: ["**/*.ts"], exclude: ["src/b.ts"] }),
    ];

    const r = await run([fake("eslint")], rules, ["src/c.ts", "src/b.ts", "src/a.ts", "x.md"]);

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.covered).toEqual([
      { rule: "alpha", files: ["src/a.ts", "src/c.ts"] },
      { rule: "zeta", files: ["src/a.ts", "src/c.ts"] },
    ]);
  });

  it("sorts violations by file, line, col, rule, message and lists rule ids sorted", async () => {
    const r = await run([fake("eslint")], [loaded("zeta"), loaded("alpha")], ["b.ts", "a.ts"]);

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.rules).toEqual(["alpha", "zeta"]);

    const keys = r.success.violations.map((v) =>
      [v.file, String(v.line), String(v.col), v.rule].join(":"),
    );

    expect(keys).toEqual([
      "a.ts:1:9:alpha",
      "a.ts:1:9:zeta",
      "a.ts:3:2:alpha",
      "a.ts:3:2:zeta",
      "b.ts:1:9:alpha",
      "b.ts:1:9:zeta",
      "b.ts:3:2:alpha",
      "b.ts:3:2:zeta",
    ]);
  });

  it("calls each engine once with its own rules and sorted, de-duplicated files", async () => {
    const calls: string[] = [];

    const r = await run(
      [fake("eslint", calls), fake("trellis", calls)],
      [loaded("b-rule", "trellis"), loaded("a-rule"), loaded("c-rule")],
      ["y.ts", "x.ts", "y.ts"],
    );

    expect(r._tag).toBe("Success");
    expect(calls).toEqual([
      "eslint:a-rule,c-rule:/repo/x.ts,/repo/y.ts",
      "trellis:b-rule:/repo/x.ts,/repo/y.ts",
    ]);
  });

  it("serializes with a fixed key order, and omits a missing fix", () => {
    const text = serializeReport({
      rules: ["r"],
      covered: [{ rule: "r", files: ["f"] }],
      violations: [{ message: "m", col: 1, line: 2, file: "f", rule: "r" }],
    });

    expect(text).toBe(
      `{\n  "rules": [\n    "r"\n  ],\n  "covered": [\n    {\n      "rule": "r",\n      "files": [\n        "f"\n      ]\n    }\n  ],\n  "violations": [\n    {\n      "rule": "r",\n      "file": "f",\n      "line": 2,\n      "col": 1,\n      "message": "m"\n    }\n  ]\n}\n`,
    );
  });

  it("fails with EngineNotRegistered for an unknown engine", async () => {
    const r = await run([fake("eslint")], [loaded("x", "trellis")], files);

    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure).toMatchObject({ _tag: "EngineNotRegistered", engine: "trellis", rule: "x" });
  });

  it("propagates an EngineError", async () => {
    const boom: Engine = {
      id: "eslint",
      decodeConfig: () => Effect.void,
      run: () => Effect.fail(new EngineError({ engine: "eslint", message: "crashed" })),
    };

    const r = await run([boom], [loaded("x")], files);

    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure).toBeInstanceOf(EngineError);
  });

  it("applies include and exclude to violations, relative to the root", async () => {
    const rule = loaded("scoped", "eslint", { include: ["src/**/*.ts"], exclude: ["src/gen/**"] });

    const r = await run(
      [fake("eslint")],
      [rule],
      ["/repo/src/a.ts", "/repo/src/gen/x.ts", "/repo/test/t.ts"],
    );

    if (r._tag !== "Success") throw new Error("expected success");
    expect(new Set(r.success.violations.map((v) => v.file))).toEqual(new Set(["src/a.ts"]));
  });

  it("drops a violation outside its own rule's scope even when another rule covers the file", async () => {
    const a = loaded("in-src", "eslint", { include: ["src/**"] });
    const b = loaded("in-test", "eslint", { include: ["test/**"] });
    const r = await run([fake("eslint")], [a, b], ["src/a.ts", "test/t.ts"]);

    if (r._tag !== "Success") throw new Error("expected success");
    const pairs = r.success.violations.map((v) => `${v.rule}@${v.file}`);
    expect([...new Set(pairs)].sort()).toEqual(["in-src@src/a.ts", "in-test@test/t.ts"]);
  });

  it("never passes a file no rule's scope matches to an engine", async () => {
    const calls: string[] = [];
    const rule = loaded("only-src", "eslint", { include: ["src/**/*.ts"] });
    const r = await run([fake("eslint", calls)], [rule], ["src/a.ts", "docs/x.ts"]);
    expect(r._tag).toBe("Success");
    expect(calls).toEqual(["eslint:only-src:/repo/src/a.ts"]);
  });

  it("does not call an engine at all when no file is in scope", async () => {
    const calls: string[] = [];
    const rule = loaded("only-src", "eslint", { include: ["src/**"] });
    await run([fake("eslint", calls)], [rule], ["docs/x.ts"]);
    expect(calls).toEqual([]);
  });

  it("reports root-relative paths: absolute vs relative input and different roots are byte-identical", async () => {
    const rules = [loaded("no-throw"), loaded("max-lines", "trellis")];
    const engines = [fake("eslint"), fake("trellis")];
    const rels = ["src/a.ts", "src/b.ts"];
    const outputs: string[] = [];

    for (const [root, input] of [
      ["/repo", rels],
      ["/repo", rels.map((f) => `/repo/${f}`)],
      ["/other/place", rels.map((f) => `/other/place/${f}`)],
      ["/other/place", rels.map((f) => `./${f}`)],
    ] as const) {
      const r = await run(engines, rules, input, root);

      if (r._tag !== "Success") throw new Error("expected success");
      outputs.push(serializeReport(r.success));
    }

    expect(new Set(outputs).size).toBe(1);
    expect(outputs[0]).toContain('"file": "src/a.ts"');
  });

  it("a violation of an unknown rule id is an EngineError", async () => {
    const liar: Engine = {
      id: "eslint",
      decodeConfig: () => Effect.void,
      run: (_rules, input) =>
        Effect.succeed(
          input.map((file) => ({ rule: "ghost", file, line: 1, col: 1, message: "m" })),
        ),
    };

    const r = await run([liar], [loaded("x")], files);

    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure).toMatchObject({ _tag: "EngineError", engine: "eslint" });
  });

  it("a violation of a rule from another engine's group is an EngineError", async () => {
    const liar: Engine = {
      id: "eslint",
      decodeConfig: () => Effect.void,
      run: (_rules, input) =>
        Effect.succeed(
          input.map((file) => ({ rule: "other", file, line: 1, col: 1, message: "m" })),
        ),
    };

    const r = await run([liar, fake("trellis")], [loaded("x"), loaded("other", "trellis")], files);

    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure).toBeInstanceOf(EngineError);
  });

  it("an input file outside the root fails with FileOutsideRoot before any engine runs", async () => {
    const calls: string[] = [];
    const r = await run([fake("eslint", calls)], [loaded("x")], ["src/a.ts", "../out.ts"]);

    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure).toMatchObject({ _tag: "FileOutsideRoot", file: "../out.ts", root: "/repo" });
    expect(calls).toEqual([]);
    const abs = await run([fake("eslint", calls)], [loaded("x")], ["/elsewhere/a.ts"]);
    expect(abs._tag).toBe("Failure");
  });

  it("strips a leading ./ from include and exclude globs", async () => {
    const calls: string[] = [];
    const rule = loaded("dotted", "eslint", { include: ["./src/**"], exclude: ["./src/gen/**"] });
    await run([fake("eslint", calls)], [rule], ["src/a.ts", "src/gen/x.ts", "test/t.ts"]);
    expect(calls).toEqual(["eslint:dotted:/repo/src/a.ts"]);
  });
});
