import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Layer, Path } from "effect";
import { engines, loadRules, runRules, testRule } from "@trellis/rules";
import { describe, expect, it } from "vitest";
import { diskFs } from "./disk-fs.js";

const rulesDir = fileURLToPath(new URL("../rules", import.meta.url));
const ids = readdirSync(rulesDir).sort();

const fsLayer = Layer.succeed(FileSystem.FileSystem, diskFs);
const layer = Layer.mergeAll(engines.pipe(Layer.provide(fsLayer)), fsLayer, Path.layer);

const loadAll = Effect.gen(function* () {
  return yield* loadRules([rulesDir]);
}).pipe(Effect.provide(layer));

describe("stack-ts rule packages", () => {
  it("loads every package under rules/ with zero errors", async () => {
    const loaded = await Effect.runPromise(loadAll);
    expect(loaded.errors).toEqual([]);
    expect(loaded.rules.map((r) => r.pkg.id).sort()).toEqual(ids);
  });

  it("scope: only non-test files under src are checked", async () => {
    const root = mkdtempSync(join(tmpdir(), "stack-ts-scope-"));
    mkdirSync(join(root, "src"));
    mkdirSync(join(root, "test"));
    const body =
      'export const f = (x: unknown): void => { void (x as any); throw new Error("x"); };\n';
    const files = ["src/a.mts", "src/b.cts", "src/c.test.ts", "test/d.ts"];
    for (const f of files) writeFileSync(join(root, f), body);
    const report = await Effect.runPromise(
      Effect.gen(function* () {
        const loaded = yield* loadRules([rulesDir]);
        return yield* runRules(loaded.rules, files, { root });
      }).pipe(Effect.provide(layer)),
    );
    const flagged = [...new Set(report.violations.map((v) => v.file))].sort();
    expect(flagged).toEqual(["src/a.mts", "src/b.cts"]);
  });

  const flaggedBy = async (ruleId: string, files: Record<string, string>) => {
    const root = mkdtempSync(join(tmpdir(), "stack-ts-scope-"));
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(dirname(join(root, f)), { recursive: true });
      writeFileSync(join(root, f), body);
    }
    const report = await Effect.runPromise(
      Effect.gen(function* () {
        const loaded = yield* loadRules([rulesDir]);
        const rules = loaded.rules.filter((r) => r.pkg.id === ruleId);
        return yield* runRules(rules, Object.keys(files), { root });
      }).pipe(Effect.provide(layer)),
    );
    return [...new Set(report.violations.map((v) => v.file))].sort();
  };

  it("scope: no-null exempts only src/live/, and covers .tsx", async () => {
    const body = "export const n = null;\n";
    const flagged = await flaggedBy("no-null", {
      "src/live/x.ts": body,
      "src/x.ts": body,
      "src/feature/live/x.ts": body,
      "src/c.tsx": body,
    });
    expect(flagged).toEqual(["src/c.tsx", "src/feature/live/x.ts", "src/x.ts"]);
  });

  it("scope: no-enum flags declare enum in a .d.ts under src", async () => {
    const flagged = await flaggedBy("no-enum", { "src/x.d.ts": "declare enum E { A }\n" });
    expect(flagged).toEqual(["src/x.d.ts"]);
  });

  const liveScope: ReadonlyArray<readonly [string, string]> = [
    ["no-ambient-io", "export const t = Date.now();\n"],
    ["no-node-builtins", 'import { join } from "node:path";\nexport const j = join;\n'],
    ["schema-at-boundary", "export const p = (s: string) => JSON.parse(s);\n"],
    ["no-live-barrel", 'export * from "./live/x";\n'],
  ];
  for (const [id, body] of liveScope) {
    it(`scope: ${id} exempts src/live/ and test files, and covers .tsx/.mts/.cts`, async () => {
      const flagged = await flaggedBy(id, {
        "src/live/x.ts": body,
        "src/x.ts": body,
        "src/c.tsx": body,
        "src/d.mts": body,
        "src/e.cts": body,
        "src/x.test.ts": body,
      });
      expect(flagged).toEqual(["src/c.tsx", "src/d.mts", "src/e.cts", "src/x.ts"]);
    });
  }

  it("scope: no-let-outside-stores allows let in *.store.ts and *.store.tsx only", async () => {
    const body = "export let n = 0;\n";
    const flagged = await flaggedBy("no-let-outside-stores", {
      "src/a.store.ts": body,
      "src/b.store.tsx": body,
      "src/c.ts": body,
      "src/f.mts": body,
      "src/g.cts": body,
      "src/live/d.ts": body,
      "src/store.ts": body,
      "src/e.store.test.ts": body,
    });
    expect(flagged).toEqual([
      "src/c.ts",
      "src/f.mts",
      "src/g.cts",
      "src/live/d.ts",
      "src/store.ts",
    ]);
  });

  it("scope: no-suppressions and no-focused-tests fire in test files, the size rules do not", async () => {
    const long = Array.from(
      { length: 301 },
      (_, i) => `export const a${String(i)} = ${String(i)};`,
    );
    const files = {
      "src/a.test.ts": `// @ts-ignore\nit.only("a", () => {});\n${long.join("\n")}\n`,
      "test/b.ts": `// @ts-ignore\nit.only("a", () => {});\n${long.join("\n")}\n`,
    };
    const suppress = ["src/a.test.ts", "test/b.ts"];
    expect(await flaggedBy("no-suppressions", files)).toEqual(suppress);
    expect(await flaggedBy("no-focused-tests", files)).toEqual(suppress);
    expect(await flaggedBy("size-limits-file", files)).toEqual([]);
    expect(await flaggedBy("size-limits-file", { "src/c.ts": `${long.join("\n")}\n` })).toEqual([
      "src/c.ts",
    ]);
  });

  for (const id of ids) {
    it(`RULES-06 renders the violation messages for ${id}`, async () => {
      const loaded = await Effect.runPromise(loadAll);
      const rule = loaded.rules.find((r) => r.pkg.id === id);
      expect(rule).toBeDefined();
      if (rule === undefined) return;
      // The bad fixtures are copied under <root>/src so the rule's own scope applies, as in a project.
      const root = mkdtempSync(join(tmpdir(), "stack-ts-messages-"));
      const files = rule.fixtures.bad.map((f, i) => {
        const dest = join("src", `f${String(i)}`, basename(f));
        mkdirSync(join(root, "src", `f${String(i)}`), { recursive: true });
        copyFileSync(join(rule.dir, f), join(root, dest));
        return dest;
      });
      const report = await Effect.runPromise(
        runRules([rule], files, { root }).pipe(Effect.provide(layer)),
      );
      const messages = [...new Set(report.violations.map((v) => v.message))].sort();
      expect(messages.length).toBeGreaterThan(0);
      expect(messages).toMatchSnapshot();
    });
  }

  for (const id of ids) {
    it(`testRule passes for ${id}`, async () => {
      const loaded = await Effect.runPromise(loadAll);
      const rule = loaded.rules.find((r) => r.pkg.id === id);
      expect(rule).toBeDefined();
      if (rule === undefined) return;
      const result = await Effect.runPromise(testRule(rule).pipe(Effect.provide(layer)));
      expect(result.failures).toEqual([]);
      expect(result.passed).toBe(true);
    });
  }
});
