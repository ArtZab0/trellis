import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Layer, Path } from "effect";
import { loadRules, makeEngines, runRules } from "@trellis/rules";
import { describe, expect, it } from "vitest";
import { stackTsOxlintPlugins } from "../src/live/plugins.js";
import { diskFs } from "./disk-fs.js";

const rulesDir = fileURLToPath(new URL("../rules", import.meta.url));
const fsLayer = Layer.succeed(FileSystem.FileSystem, diskFs);
const engines = makeEngines({ plugins: stackTsOxlintPlugins });
const layer = Layer.mergeAll(engines.pipe(Layer.provide(fsLayer)), fsLayer, Path.layer);

const loadOne = (ruleId: string) =>
  Effect.gen(function* () {
    const loaded = yield* loadRules([rulesDir]);
    const rule = loaded.rules.find((r) => r.pkg.id === ruleId);

    if (rule === undefined) throw new Error(`${ruleId} is not loaded`);

    return rule;
  }).pipe(Effect.provide(layer));

const flaggedBy = async (ruleId: string, files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "stack-ts-scope-"));

  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), body);
  }

  const rule = await Effect.runPromise(loadOne(ruleId));

  const report = await Effect.runPromise(
    runRules([rule], Object.keys(files), { root }).pipe(Effect.provide(layer)),
  );

  return [...new Set(report.violations.map((v) => v.file))].sort();
};

/** Violations per bad fixture, so every form in a multi-form file is shown to fire. */
const countsIn = async (ruleId: string, bad: ReadonlyArray<string>) => {
  const rule = await Effect.runPromise(loadOne(ruleId));
  const root = mkdtempSync(join(tmpdir(), "stack-ts-counts-"));

  const files = bad.map((f) => {
    const dest = join("src", f);
    mkdirSync(dirname(join(root, dest)), { recursive: true });
    copyFileSync(join(rule.dir, "fixtures/bad", f), join(root, dest));

    return dest;
  });

  const report = await Effect.runPromise(
    runRules([rule], files, { root }).pipe(Effect.provide(layer)),
  );

  return files.map((f) => report.violations.filter((v) => v.file === f).length);
};

describe("UI and lifecycle rules: every form fires", () => {
  it("no-use-effect-in-product flags every form in a bad fixture", async () => {
    expect(
      await countsIn("no-use-effect-in-product", [
        "named.tsx",
        "alias.tsx",
        "member.tsx",
        "namespace.tsx",
        "destructure.tsx",
        "computed.tsx",
        "reexport.ts",
        "export-all.ts",
      ]),
    ).toEqual([3, 1, 1, 1, 1, 1, 1, 1]);
  });

  it("ui-kit-only flags every intrinsic tag and element call, and parses JSX in .tsx", async () => {
    expect(
      await countsIn("ui-kit-only", [
        "div.tsx",
        "button.tsx",
        "svg.tsx",
        "nested.tsx",
        "namespaced.tsx",
        "custom-element.tsx",
        "create-element.ts",
        "runtime-call.ts",
        "renamed-import.ts",
      ]),
    ).toEqual([1, 1, 2, 1, 1, 1, 3, 4, 4]);
  });

  it("machine-for-lifecycle flags each lifecycle union in a bad fixture", async () => {
    expect(
      await countsIn("machine-for-lifecycle", [
        "alias.ts",
        "alias-suffix.ts",
        "property.ts",
        "class-field.ts",
        "component.tsx",
        "names.ts",
        "nullable.ts",
        "wrapped.ts",
      ]),
    ).toEqual([1, 2, 6, 1, 2, 3, 6, 3]);
  });

  it("scope: machine-for-lifecycle exempts only *.machine.ts and *.machine.tsx", async () => {
    const body = 'export type Status = "a" | "b" | "c";\n';

    const flagged = await flaggedBy("machine-for-lifecycle", {
      "src/order.machine.ts": body,
      "src/ui.machine.tsx": body,
      "src/order.ts": body,
      "src/machine.ts": body,
      "src/order.machine.test.ts": body,
      "src/order.machine.ts.ts": body,
      "src/x.tsx": body,
    });

    expect(flagged).toEqual([
      "src/machine.ts",
      "src/order.machine.ts.ts",
      "src/order.ts",
      "src/x.tsx",
    ]);
  });

  it("scope: no-use-effect-in-product and ui-kit-only exempt no directory by name", async () => {
    const effect = 'import { useEffect } from "react";\nuseEffect(() => {});\n';
    const jsx = "export const a = <div />;\n";
    const dirs = ["framework", "ui-kit", "vendor"];
    const eff = Object.fromEntries(dirs.map((d) => [`src/${d}/a.tsx`, effect]));
    const tag = Object.fromEntries(dirs.map((d) => [`src/${d}/a.tsx`, jsx]));
    expect(await flaggedBy("no-use-effect-in-product", eff)).toEqual(Object.keys(eff).sort());
    expect(await flaggedBy("ui-kit-only", tag)).toEqual(Object.keys(tag).sort());
  });
});
