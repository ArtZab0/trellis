import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Path, PlatformError } from "effect";
import { describe, expect, it } from "vitest";
import {
  type Engine,
  Engines,
  loadRulePackage,
  RuleLoadError,
  runRules,
  serializeReport,
  testRule,
} from "../src/index.js";
import { dependencyCruiserEngine } from "../src/live/dependency-cruiser.js";

const fixtures = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures/engines");
const ruleDir = join(fixtures, "no-src-imports-test");

const fsError = (method: string, path: string) =>
  PlatformError.systemError({
    _tag: "NotFound",
    module: "FileSystem",
    method,
    description: "failed",
    pathOrDescriptor: path,
  });

/** The real disk, read-only, behind the FileSystem service. */
const diskFs = FileSystem.makeNoop({
  exists: (path) =>
    Effect.try({
      try: () => statSync(path).isFile() || statSync(path).isDirectory(),
      catch: () => fsError("exists", path),
    }).pipe(Effect.orElseSucceed(() => false)),
  readFileString: (path) =>
    Effect.try({
      try: () => readFileSync(path, "utf8"),
      catch: () => fsError("readFileString", path),
    }),
  stat: (path) =>
    Effect.try({
      try: () =>
        ({
          type: statSync(path).isFile() ? "File" : "Directory",
        }) as unknown as FileSystem.File.Info,
      catch: () => fsError("stat", path),
    }),
  readDirectory: (path, options) =>
    Effect.try({
      try: () =>
        readdirSync(path, {
          recursive: options?.recursive ?? false,
          encoding: "utf8",
        }),
      catch: () => fsError("readDirectory", path),
    }),
});

// The engine reads importing files through the FileSystem service; here that is the real disk.
const depcruise: Engine = Effect.runSync(
  dependencyCruiserEngine.pipe(Effect.provideService(FileSystem.FileSystem, diskFs)),
);

const engines = new Map([[depcruise.id, depcruise]]);

const provide = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Engines | Path.Path>) =>
  effect.pipe(
    Effect.provideService(FileSystem.FileSystem, diskFs),
    Effect.provideService(Engines, engines),
    Effect.provide(Path.layer),
  );

const loadRule = (dir: string) => Effect.runPromise(provide(loadRulePackage(dir)));

/** Deterministic Fisher-Yates with a fixed LCG, so the test itself uses no randomness. */
const shuffled = <A>(xs: ReadonlyArray<A>, seed: number): A[] => {
  const out = [...xs];
  let state = seed;

  for (let i = out.length - 1; i > 0; i--) {
    state = (state * 1103515245 + 12345) % 2147483648;
    const j = state % (i + 1);
    const a = out[i];
    const b = out[j];

    if (a !== undefined && b !== undefined) {
      out[i] = b;
      out[j] = a;
    }
  }

  return out;
};

/** A copy of the sample rule in a temp dir, with its config replaced by `config`. */
const withConfig = (config: string): string => {
  const dir = join(mkdtempSync(join(tmpdir(), "trellis-depcruise-")), "no-src-imports-test");
  cpSync(ruleDir, dir, { recursive: true });
  writeFileSync(join(dir, "config.json"), config);

  return dir;
};

const project = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), "trellis-depcruise-"));

  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }

  return dir;
};

describe("dependency-cruiser engine", () => {
  it("passes testRule on the sample rule", async () => {
    const rule = await loadRule(ruleDir);
    const result = await Effect.runPromise(provide(testRule(rule)));
    expect(result).toEqual({
      rule: "no-src-imports-test",
      passed: true,
      failures: [],
    });
  });

  it("reports a forbidden import at the line and column of its specifier", async () => {
    const rule = await loadRule(ruleDir);
    const file = join(ruleDir, "fixtures/bad/src/a.ts");
    const found = await Effect.runPromise(depcruise.run([rule], [file], { root: ruleDir }));
    expect(found.map((v) => [v.rule, v.file, v.line, v.col])).toEqual([
      ["no-src-imports-test", file, 2, 24],
    ]);
    expect(found[0]?.message).toContain("fixtures/good/test/helper.ts");
  });

  it("finds each kind of import, and falls back to 1:1 when the text has none", async () => {
    const dir = project({
      "src/a.ts": ['import { x } from "./d.js";', "", 'export * from "../test/b.js";', "", ""].join(
        "\n",
      ),
      "src/e.ts": 'const m = await import("../test/b.js");\nexport { m };\n',
      "src/f.cjs": '\n\n  const b = require("../test/b.js");\n',
      "src/g.ts": '/// <reference path="../test/b.ts" />\nexport const g = 1;\n',
      "src/d.ts": "export const x = 1;\n",
      "test/b.ts": "export const b = 1;\n",
    });

    const rule = await loadRule(ruleDir);

    const at = async (name: string) => {
      const file = join(dir, name);
      const found = await Effect.runPromise(depcruise.run([rule], [file], { root: dir }));

      return found.map((v) => [v.line, v.col]);
    };

    expect(await at("src/a.ts")).toEqual([[3, 15]]);
    expect(await at("src/e.ts")).toEqual([[1, 24]]);
    expect(await at("src/f.cjs")).toEqual([[3, 21]]);
    expect(await at("src/g.ts")).toEqual([[1, 1]]);
  });

  it("finds a forbidden import across two files and stays silent on a clean one", async () => {
    const dir = project({
      "src/a.ts": 'import { b } from "../test/b.js";\nexport const a = b;\n',
      "src/c.ts": 'import { d } from "./d.js";\nexport const c = d;\n',
      "src/d.ts": "export const d = 1;\n",
      "test/b.ts": "export const b = 1;\n",
    });

    const rule = await loadRule(ruleDir);
    const files = ["src/a.ts", "src/c.ts", "src/d.ts", "test/b.ts"].map((f) => join(dir, f));
    const found = await Effect.runPromise(depcruise.run([rule], files, { root: dir }));
    expect(found.map((v) => v.file)).toEqual([join(dir, "src/a.ts")]);
  });

  it("skips files that are not JS or TS", async () => {
    const dir = project({ "src/a.md": "# hi\n", "src/data.json": "{}" });
    const rule = await loadRule(ruleDir);

    const found = await Effect.runPromise(
      depcruise.run([rule], [join(dir, "src/a.md"), join(dir, "src/data.json")], { root: dir }),
    );

    expect(found).toEqual([]);
  });

  it("rejects bad configs as invalid-config", async () => {
    const bad = [
      '{ "to": { "path": "x" } }',
      '{ "from": { "path": "x" } }',
      '{ "from": {}, "to": {}, "name": "x" }',
      '{ "from": {}, "to": {}, "scope": "folder" }',
      '{ "from": {}, "to": {}, "bogus": 1 }',
      '{ "from": {}, "to": {}, "severity": "loud" }',
      '{ "from": { "path": "(" }, "to": {} }',
      '{ "from": { "bogusKey": 1 }, "to": {} }',
      "[]",
      "{ not json",
    ];

    for (const config of bad) {
      const dir = withConfig(config);
      const result = await Effect.runPromise(provide(loadRulePackage(dir)).pipe(Effect.result));
      expect(result._tag, config).toBe("Failure");

      if (result._tag !== "Failure") continue;
      expect(result.failure, config).toBeInstanceOf(RuleLoadError);
      expect(result.failure, config).toMatchObject({
        reason: "invalid-config",
        rule: "no-src-imports-test",
      });
    }
  });

  it("RULES-02 gives byte-identical reports across 5 shuffled runs", async () => {
    const rule = await loadRule(ruleDir);

    const files = [
      "fixtures/bad/src/a.ts",
      "fixtures/good/src/ok.ts",
      "fixtures/good/src/util.ts",
      "fixtures/good/test/helper.ts",
    ].map((f) => join(ruleDir, f));

    const reports: string[] = [];

    for (let seed = 1; seed <= 5; seed++) {
      const report = await Effect.runPromise(
        provide(runRules([rule], shuffled(files, seed), { root: ruleDir })),
      );

      reports.push(serializeReport(report));
    }

    expect(new Set(reports).size).toBe(1);
    expect(reports[0]).toContain('"file": "fixtures/bad/src/a.ts"');
    expect(reports[0]).not.toContain('"file": "fixtures/good');
  });
});
