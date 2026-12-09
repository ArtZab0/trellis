import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Layer, Path } from "effect";
import { describe, expect, it } from "vitest";
import { engines, Engines, loadRulePackage, runRules, serializeReport } from "../../src/index.js";
import { diskFs } from "./disk-fs.js";

const samples = join(fileURLToPath(new URL("..", import.meta.url)), "fixtures", "engines");
const IDS = ["no-explicit-any", "no-new-date", "no-src-imports-test", "max-params"];

const layer = Layer.mergeAll(
  engines.pipe(Layer.provide(Layer.succeed(FileSystem.FileSystem, diskFs))),
  Layer.succeed(FileSystem.FileSystem, diskFs),
  Path.layer,
);

/** A project whose files are the bad fixtures of the four sample rule packages. */
const project = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "trellis-engines-"));
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "test"));
  const bad = (id: string, name = "a.ts") => join(samples, id, "fixtures", "bad", name);
  cpSync(bad("no-explicit-any"), join(dir, "src", "any.ts"));
  cpSync(bad("no-new-date"), join(dir, "src", "date.ts"));
  cpSync(bad("max-params"), join(dir, "src", "params.ts"));
  writeFileSync(join(dir, "test", "helper.ts"), "export const helper = 1;\n");
  writeFileSync(
    join(dir, "src", "dep.ts"),
    'import { helper } from "../test/helper.js";\nexport const h = helper;\n',
  );
  return dir;
};

const run = <A, E>(effect: Effect.Effect<A, E, Engines | FileSystem.FileSystem | Path.Path>) =>
  Effect.runPromise(effect.pipe(Effect.provide(layer)));

describe("engines layer", () => {
  it("registers the four engines by manifest id", async () => {
    const ids = await run(
      Effect.gen(function* () {
        const map = yield* Engines;
        return [...map.keys()].sort();
      }),
    );
    expect(ids).toEqual(["ast-grep", "dependency-cruiser", "eslint", "trellis"]);
  });

  it("runRules over the four sample packages reports violations from every engine", async () => {
    const root = project();
    const files = ["any", "date", "params", "dep"].map((n) => join(root, "src", `${n}.ts`));
    const report = await run(
      Effect.gen(function* () {
        const rules = yield* Effect.forEach(IDS, (id) => loadRulePackage(join(samples, id)));
        return yield* runRules(rules, files, { root });
      }),
    );
    expect(new Set(report.violations.map((v) => v.rule))).toEqual(new Set(IDS));
    expect(report.rules).toEqual([...IDS].sort());
  });

  it("RULES-02: the combined report is byte-identical across 5 runs and file orders", async () => {
    const root = project();
    const files = ["any", "date", "params", "dep"].map((n) => join(root, "src", `${n}.ts`));
    const out: string[] = [];
    for (let i = 0; i < 5; i++) {
      out.push(
        await run(
          Effect.gen(function* () {
            const ids = i % 2 === 0 ? IDS : [...IDS].reverse();
            const rules = yield* Effect.forEach(ids, (id) => loadRulePackage(join(samples, id)));
            const order = i % 2 === 0 ? files : [...files].reverse();
            return serializeReport(yield* runRules(rules, order, { root }));
          }),
        ),
      );
    }
    expect(new Set(out).size).toBe(1);
    for (const id of IDS) expect(out[0]).toContain(`"rule": "${id}"`);
  });
});
