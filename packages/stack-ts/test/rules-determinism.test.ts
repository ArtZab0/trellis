import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Layer, Path } from "effect";
import { loadRules, makeEngines, runRules, serializeReport } from "@trellis/rules";
import { describe, expect, it } from "vitest";
import { stackTsOxlintPlugins } from "../src/live/plugins.js";
import { diskFs } from "./disk-fs.js";

const rulesDir = fileURLToPath(new URL("../rules", import.meta.url));
const fsLayer = Layer.succeed(FileSystem.FileSystem, diskFs);

const layer = Layer.mergeAll(
  makeEngines({ plugins: stackTsOxlintPlugins }).pipe(Layer.provide(fsLayer)),
  fsLayer,
  Path.layer,
);

describe("message snapshots", () => {
  it("hold exactly one entry per rule directory", () => {
    const snap = readFileSync(
      new URL("./__snapshots__/rules.test.ts.snap", import.meta.url),
      "utf8",
    );

    const recorded = [
      ...snap.matchAll(/^exports\[`.* RULES-06 renders the violation messages for (.+) 1`\]/gm),
    ]
      .map((m) => m[1])
      .sort();

    expect(recorded).toEqual(readdirSync(rulesDir).sort());
  });
});

describe("RULES-08: the oxlint engine is deterministic", () => {
  it("5 runs of every oxlint rule over all their fixtures give byte-identical reports", async () => {
    const root = mkdtempSync(join(tmpdir(), "stack-ts-rules08-"));
    const loaded = await Effect.runPromise(loadRules([rulesDir]).pipe(Effect.provide(layer)));
    const rules = loaded.rules.filter((r) => r.pkg.engine === "oxlint");
    expect(rules.length).toBe(19);

    const files = rules.flatMap((rule) =>
      [...rule.fixtures.bad, ...rule.fixtures.good].map((f) => {
        const dest = join("src", rule.pkg.id, f.replace(/^fixtures\//, ""));
        mkdirSync(dirname(join(root, dest)), { recursive: true });
        copyFileSync(join(rule.dir, f), join(root, dest));

        return dest;
      }),
    );

    const run = () =>
      Effect.runPromise(
        runRules(rules, files, { root }).pipe(Effect.provide(layer), Effect.map(serializeReport)),
      );

    const reports: string[] = [];

    for (let i = 0; i < 5; i += 1) reports.push(await run());

    for (const rule of rules) expect(reports[0]).toContain(`"rule": "${rule.pkg.id}"`);
    expect(new Set(reports).size).toBe(1);
  }, 240_000);
});
