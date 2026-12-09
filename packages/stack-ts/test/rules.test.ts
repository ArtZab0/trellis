import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  it("scope: no-null skips src/live but flags other src files", async () => {
    const root = mkdtempSync(join(tmpdir(), "stack-ts-null-"));
    mkdirSync(join(root, "src", "live"), { recursive: true });
    const files = ["src/live/x.ts", "src/x.ts"];
    for (const f of files) writeFileSync(join(root, f), "export const n = null;\n");
    const report = await Effect.runPromise(
      Effect.gen(function* () {
        const loaded = yield* loadRules([rulesDir]);
        const rules = loaded.rules.filter((r) => r.pkg.id === "no-null");
        return yield* runRules(rules, files, { root });
      }).pipe(Effect.provide(layer)),
    );
    expect([...new Set(report.violations.map((v) => v.file))]).toEqual(["src/x.ts"]);
  });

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
