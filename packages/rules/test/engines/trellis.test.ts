import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Option, Path } from "effect";
import { describe, expect, it } from "vitest";
import { eslintEngine } from "../../src/engines/eslint.js";
import { trellisEngine } from "../../src/engines/trellis.js";
import {
  type Engine,
  Engines,
  loadRulePackage,
  type LoadedRule,
  runRules,
  serializeReport,
  testRule,
} from "../../src/index.js";
import { diskFs } from "./disk-fs.js";

const fixtures = join(fileURLToPath(new URL("..", import.meta.url)), "fixtures");

const make = (eff: Effect.Effect<Engine, never, FileSystem.FileSystem>, fs = diskFs) =>
  Effect.runPromise(eff.pipe(Effect.provideService(FileSystem.FileSystem, fs)));

const engine = await make(trellisEngine);

const run = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Engines | Path.Path>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, diskFs),
      Effect.provideService(Engines, new Map([[engine.id, engine]])),
      Effect.provide(Path.layer),
      Effect.result,
    ),
  );

type Outcome<A> =
  | { readonly _tag: "Success"; readonly success: A }
  | { readonly _tag: "Failure"; readonly failure: unknown };

const ok = <A>(r: Outcome<A>): A => {
  if (r._tag === "Failure") throw new Error(`expected success: ${String(r.failure)}`);
  return r.success;
};

const SAMPLES = ["max-file-lines", "max-function-lines", "max-complexity", "max-params"];

const loadSample = async (id: string): Promise<LoadedRule> => {
  const r = await run(loadRulePackage(join(fixtures, "engines", id)));
  if (r._tag !== "Success") throw new Error(`expected ${id} to load: ${String(r.failure)}`);
  return r.success;
};

/** A rule built in memory, for configs and files that need no fixture directory. */
const memRule = (id: string, engineId: "trellis" | "eslint", config: string): LoadedRule => ({
  dir: "/virtual",
  pkg: {
    version: 1,
    id,
    kind: "structure",
    engine: engineId,
    scope: { include: ["**/*.ts"] },
    tier: 1,
    message: "message.md",
    fixtures: { bad: "fixtures/bad", good: "fixtures/good" },
    config: "config",
  },
  configText: Option.some(config),
  fixtures: { bad: [], good: [] },
});

const cfg = (check: string, max: number) => JSON.stringify({ check, max });

const inMemory = async (
  eff: Effect.Effect<Engine, never, FileSystem.FileSystem>,
  rule: LoadedRule,
  files: Readonly<Record<string, string>>,
) => {
  const fs = { ...diskFs, readFileString: (p: string) => Effect.succeed(files[p] ?? "") };
  const eng = await make(eff, fs);
  return ok(
    await Effect.runPromise(Effect.result(eng.run([rule], Object.keys(files), { root: "/" }))),
  );
};

const places = (vs: ReadonlyArray<{ line: number; col: number }>) => vs.map((v) => [v.line, v.col]);

describe("trellis engine samples", () => {
  it.each(SAMPLES)("%s passes testRule", async (id) => {
    const r = ok(await run(testRule(await loadSample(id))));
    expect(r).toEqual({ rule: id, passed: true, failures: [] });
  });
});

describe("trellis engine boundaries", () => {
  const body = (n: number) => `function f() {\n${"  g();\n".repeat(n - 2)}}\n`;

  it("file-lines counts physical lines, with or without a trailing newline", async () => {
    const rule = memRule("r", "trellis", cfg("file-lines", 3));
    const at = async (text: string) =>
      (await inMemory(trellisEngine, rule, { "/a.ts": text })).length;
    expect(await at("a\nb\nc\n")).toBe(0);
    expect(await at("a\nb\nc")).toBe(0);
    expect(await at("a\nb\nc\nd")).toBe(1);
    expect(await at("a\nb\nc\nd\n")).toBe(1);
    expect(await at("")).toBe(0);
    const lines301 = `${"x;\n".repeat(300)}x;`;
    const max300 = memRule("r", "trellis", cfg("file-lines", 300));
    expect(await inMemory(trellisEngine, max300, { "/a.ts": lines301 })).toHaveLength(1);
  });

  it("function-lines passes at exactly max and fails at max + 1", async () => {
    const rule = memRule("r", "trellis", cfg("function-lines", 4));
    expect(await inMemory(trellisEngine, rule, { "/a.ts": body(4) })).toEqual([]);
    const over = await inMemory(trellisEngine, rule, { "/a.ts": body(5) });
    expect(places(over)).toEqual([[1, 1]]);
  });

  it("function-lines covers methods, accessors, constructors and arrows", async () => {
    const rule = memRule("r", "trellis", cfg("function-lines", 1));
    const text = [
      "class A {",
      "  constructor() {",
      "    g();",
      "  }",
      "  get x() {",
      "    return 1;",
      "  }",
      "  m() {",
      "    g();",
      "  }",
      "}",
      "const h = () => {",
      "  g();",
      "};",
      "",
    ].join("\n");
    const out = await inMemory(trellisEngine, rule, { "/a.ts": text });
    expect(places(out)).toEqual([
      [2, 3],
      [5, 3],
      [8, 3],
      [12, 14],
    ]);
  });

  it("params passes at exactly max, fails at max + 1, and ignores this", async () => {
    const rule = memRule("r", "trellis", cfg("params", 2));
    const at = async (sig: string) =>
      (await inMemory(trellisEngine, rule, { "/a.ts": `function f(${sig}) {}\n` })).length;
    expect(await at("a: 1, b: 2")).toBe(0);
    expect(await at("this: X, a: 1, b: 2")).toBe(0);
    expect(await at("a: 1, b: 2, c: 3")).toBe(1);
    expect(await at("this: X, a: 1, b: 2, c: 3")).toBe(1);
  });

  it("complexity passes at exactly max and fails at max + 1", async () => {
    const rule = memRule("r", "trellis", cfg("complexity", 3));
    const fn = (ifs: number) => `function f(a) {\n${"  if (a) g();\n".repeat(ifs)}}\n`;
    expect(await inMemory(trellisEngine, rule, { "/a.ts": fn(2) })).toEqual([]);
    expect(places(await inMemory(trellisEngine, rule, { "/a.ts": fn(3) }))).toEqual([[1, 1]]);
  });

  it("reports columns in UTF-16 units, 1-based, and parses tsx", async () => {
    const rule = memRule("r", "trellis", cfg("params", 0 + 1));
    const text = 'const s = "\u{1F600}"; const f = (a: 1, b: 2) => <div />;\n';
    const out = await inMemory(trellisEngine, rule, { "/a.tsx": text });
    expect(places(out)).toEqual([[1, text.indexOf("=>") + 1]]);
  });

  it("skips other files silently and reports under the rule id with a placeholder message", async () => {
    const rule = memRule("max-p", "trellis", cfg("params", 1));
    const out = await inMemory(trellisEngine, rule, {
      "/a.js": "function f(a, b) {}",
      "/b.json": "{}",
      "/c.mts": "function f(a, b) {}",
    });
    expect(out.map((v) => [v.rule, v.file, v.message])).toEqual([
      ["max-p", "/c.mts", "see message.md of rule max-p"],
    ]);
  });
});

describe("trellis engine syntax errors", () => {
  it("fails with an EngineError naming the file and the first diagnostic", async () => {
    const rule = memRule("r", "trellis", cfg("params", 2));
    const fs = { ...diskFs, readFileString: () => Effect.succeed("export const = ;\n") };
    const eng = await make(trellisEngine, fs);
    const r = await Effect.runPromise(
      Effect.result(eng.run([rule], ["/virtual/broken.ts"], { root: "/" })),
    );
    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure).toMatchObject({ _tag: "EngineError", engine: "trellis" });
    expect(r.failure.message).toContain("/virtual/broken.ts");
    expect(r.failure.message).toContain("1:14");
  });
});

describe("trellis engine decodeConfig", () => {
  const decode = (text: string) => Effect.runPromise(Effect.result(engine.decodeConfig(text)));

  it.each([
    ["file-lines", cfg("file-lines", 300)],
    ["function-lines", cfg("function-lines", 60)],
    ["complexity", cfg("complexity", 10)],
    ["params", cfg("params", 4)],
  ])("accepts %s with max", async (_n, text) => {
    expect((await decode(text))._tag).toBe("Success");
  });

  it.each([
    ["not JSON", "{"],
    ["missing max", '{"check":"params"}'],
    ["unknown key", '{"check":"params","max":2,"min":1}'],
    ["unknown check", '{"check":"nope","max":2}'],
    ["zero max", cfg("params", 0)],
    ["fractional max", '{"check":"params","max":1.5}'],
    ["allow on a size check", '{"check":"params","max":2,"allow":["x"]}'],
    ["no check", '{"max":2}'],
  ])("rejects %s", async (_n, text) => {
    expect((await decode(text))._tag).toBe("Failure");
  });

  it.each(["comments", "suppressions"])("rejects %s with a pointer to task 4", async (check) => {
    const r = await decode(JSON.stringify({ check, max: 1 }));
    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure.message).toContain("task 4");
  });

  it.each(["bad-trellis-no-max", "bad-trellis-comments-check"])(
    "%s fails to load with invalid-config",
    async (id) => {
      const r = await run(loadRulePackage(join(fixtures, "engines-broken", id)));
      if (r._tag !== "Failure") throw new Error("expected failure");
      expect(r.failure).toMatchObject({ _tag: "RuleLoadError", reason: "invalid-config" });
    },
  );
});

describe("complexity agrees with ESLint's complexity rule", () => {
  const shared = join(fixtures, "complexity", "shared.ts");

  it.each([1, 2, 3, 4, 5, 6, 8])(
    "flags the same functions at the same line and column at max %i",
    async (max) => {
      const eslint = await make(eslintEngine);
      const es = memRule("es", "eslint", JSON.stringify({ rules: { complexity: ["error", max] } }));
      const tr = memRule("tr", "trellis", cfg("complexity", max));
      const spots = async (eng: Engine, rule: LoadedRule) =>
        ok(await Effect.runPromise(Effect.result(eng.run([rule], [shared], { root: "/" }))))
          .map((v) => [v.line, v.col])
          .sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0) || (a[1] ?? 0) - (b[1] ?? 0));
      const expected = await spots(eslint, es);
      expect(await spots(engine, tr)).toEqual(expected);
      if (max === 1) expect(expected.length).toBeGreaterThan(8);
    },
  );
});

describe("trellis engine determinism", () => {
  it("RULES-02: 5 runs with shuffled file order give byte-identical report JSON", async () => {
    const rules = await Promise.all(SAMPLES.map(loadSample));
    const files = rules.flatMap((r) =>
      ["bad", "good"].map((k) => join(r.dir, "fixtures", k, "a.ts")),
    );
    const out: string[] = [];
    for (let i = 0; i < 5; i++) {
      const sorted = [...files].sort();
      const shuffled = i % 2 === 0 ? sorted : [...sorted].reverse();
      const rs = i % 2 === 0 ? rules : [...rules].reverse();
      const r = await run(
        runRules(rs, shuffled, { root: join(fixtures, "engines") }).pipe(
          Effect.map(serializeReport),
        ),
      );
      out.push(ok(r));
    }
    expect(new Set(out).size).toBe(1);
    expect(out[0]).toContain('"rule": "max-params"');
  });
});
