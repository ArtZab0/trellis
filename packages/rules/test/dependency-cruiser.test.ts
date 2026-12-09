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
import { dependencyCruiserEngineAt } from "../src/live/dependency-cruiser.js";

const fixtures = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures/engines");
const ruleDir = join(fixtures, "no-src-imports-test");
const fixturesDir = join(ruleDir, "fixtures");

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

// Paths in `from`/`to` regexes are relative to the baseDir, here the sample rule's fixtures.
const depcruise: Engine = dependencyCruiserEngineAt(fixturesDir);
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

  it("reports a forbidden import on the importing file at 1:1 under the rule id", async () => {
    const rule = await loadRule(ruleDir);
    const file = join(fixturesDir, "bad/src/a.ts");
    const found = await Effect.runPromise(depcruise.run([rule], [file]));
    expect(found.map((v) => [v.rule, v.file, v.line, v.col])).toEqual([
      ["no-src-imports-test", file, 1, 1],
    ]);
    expect(found[0]?.message).toContain("good/test/helper.ts");
  });

  it("finds a forbidden import across two files and stays silent on a clean one", async () => {
    const dir = project({
      "src/a.ts": 'import { b } from "../test/b.js";\nexport const a = b;\n',
      "src/c.ts": 'import { d } from "./d.js";\nexport const c = d;\n',
      "src/d.ts": "export const d = 1;\n",
      "test/b.ts": "export const b = 1;\n",
    });
    const rule = await loadRule(ruleDir);
    const engine = dependencyCruiserEngineAt(dir);
    const files = ["src/a.ts", "src/c.ts", "src/d.ts", "test/b.ts"].map((f) => join(dir, f));
    const found = await Effect.runPromise(engine.run([rule], files));
    expect(found.map((v) => v.file)).toEqual([join(dir, "src/a.ts")]);
  });

  it("skips files that are not JS or TS", async () => {
    const dir = project({ "src/a.md": "# hi\n", "src/data.json": "{}" });
    const rule = await loadRule(ruleDir);
    const engine = dependencyCruiserEngineAt(dir);
    const found = await Effect.runPromise(
      engine.run([rule], [join(dir, "src/a.md"), join(dir, "src/data.json")]),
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
    const files = ["bad/src/a.ts", "good/src/ok.ts", "good/src/util.ts", "good/test/helper.ts"].map(
      (f) => join(fixturesDir, f),
    );
    const reports: string[] = [];
    for (let seed = 1; seed <= 5; seed++) {
      const report = await Effect.runPromise(
        provide(runRules([rule], shuffled(files, seed), { root: fixturesDir })),
      );
      reports.push(serializeReport(report));
    }
    expect(new Set(reports).size).toBe(1);
    expect(reports[0]).toContain('"file": "bad/src/a.ts"');
    expect(reports[0]).not.toContain('"file": "good');
  });
});
