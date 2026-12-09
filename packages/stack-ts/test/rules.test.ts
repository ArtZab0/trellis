import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Layer, Path } from "effect";
import { Engines, engines, loadRules, renderMessage, runRules, testRule } from "@trellis/rules";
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

  for (const id of ids) {
    it(`RULES-06 renders the violation message for ${id}`, async () => {
      const loaded = await Effect.runPromise(loadAll);
      const rule = loaded.rules.find((r) => r.pkg.id === id);
      expect(rule).toBeDefined();
      if (rule === undefined) return;
      const seen = await Effect.runPromise(
        Effect.gen(function* () {
          const engine = (yield* Engines).get(rule.pkg.engine);
          if (engine === undefined) return [];
          const bad = rule.fixtures.bad.map((f) => join(rule.dir, f));
          return yield* engine.run([rule], bad, { root: rule.dir });
        }).pipe(Effect.provide(layer)),
      );
      const first = seen.find((v) => v.rule === id);
      expect(first).toBeDefined();
      if (first === undefined) return;
      expect(renderMessage(rule.message, first.message)).toMatchSnapshot();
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
