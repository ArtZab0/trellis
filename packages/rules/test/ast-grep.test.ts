import { cpSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Option, Path, PlatformError } from "effect";
import { describe, expect, it } from "vitest";
import {
  type Engine,
  Engines,
  type LoadedRule,
  loadRulePackage,
  RuleLoadError,
  runRules,
  serializeReport,
  testRule,
} from "../src/index.js";
import { astGrepEngine } from "../src/engines/ast-grep.js";

const fixtures = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures/engines");
const ruleDir = join(fixtures, "no-new-date");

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
      try: () => readdirSync(path, { recursive: options?.recursive ?? false, encoding: "utf8" }),
      catch: () => fsError("readDirectory", path),
    }),
});

const astGrep: Engine = Effect.runSync(
  astGrepEngine.pipe(Effect.provideService(FileSystem.FileSystem, diskFs)),
);

const engines = new Map([[astGrep.id, astGrep]]);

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
  const dir = join(mkdtempSync(join(tmpdir(), "trellis-astgrep-")), "no-new-date");
  cpSync(ruleDir, dir, { recursive: true });
  writeFileSync(join(dir, "config.yaml"), config);

  return dir;
};

describe("ast-grep engine", () => {
  it("passes testRule on the sample rule", async () => {
    const rule = await loadRule(ruleDir);
    const result = await Effect.runPromise(provide(testRule(rule)));
    expect(result).toEqual({ rule: "no-new-date", passed: true, failures: [] });
  });

  it("reports 1-based positions under the Trellis rule id", async () => {
    const rule = await loadRule(ruleDir);
    const file = join(ruleDir, "fixtures/bad/a.ts");
    const found = await Effect.runPromise(astGrep.run([rule], [file], { root: "/" }));
    expect(found.map((v) => [v.rule, v.line, v.col])).toEqual([
      ["no-new-date", 1, 20],
      ["no-new-date", 2, 35],
    ]);
  });

  it("parses .tsx files as Tsx", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trellis-astgrep-"));
    const file = join(dir, "view.tsx");
    writeFileSync(file, "export const v = <p>{new Date().getTime()}</p>;\n");
    const base = await loadRule(ruleDir);

    const rule: LoadedRule = {
      ...base,
      message: { headline: "Headline.", fix: "do the fix.", body: "" },
      configText: Option.some("language: Tsx\nrule: { pattern: new Date($$$A) }\n"),
      baseline: Option.none(),
    };

    const found = await Effect.runPromise(astGrep.run([rule], [file], { root: "/" }));
    expect(found.map((v) => [v.line, v.col])).toEqual([[1, 22]]);
  });

  it("rejects a config without rule as invalid-config", async () => {
    const dir = withConfig("language: TypeScript\n");
    const result = await Effect.runPromise(provide(loadRulePackage(dir)).pipe(Effect.result));
    expect(result._tag).toBe("Failure");

    if (result._tag !== "Failure") return;
    expect(result.failure).toBeInstanceOf(RuleLoadError);
    expect(result.failure).toMatchObject({ reason: "invalid-config", rule: "no-new-date" });
  });

  it("rejects malformed YAML and unsupported languages", async () => {
    for (const bad of ["rule: [unclosed\n", "language: Python\nrule: { pattern: x }\n", "- a\n"]) {
      const result = await Effect.runPromise(astGrep.decodeConfig(bad).pipe(Effect.result));
      expect(result._tag).toBe("Failure");
    }
  });

  it("reports non-JSON YAML values as a config-shape error, not a YAML error", async () => {
    const text = "language: TypeScript\nrule: { pattern: foo }\nutils: .nan\n";
    const result = await Effect.runPromise(astGrep.decodeConfig(text).pipe(Effect.result));
    expect(result._tag).toBe("Failure");

    if (result._tag !== "Failure") return;
    expect(result.failure.message).toContain("rule.yaml is not plain JSON-compatible data");
    expect(result.failure.message).not.toContain("not valid YAML");
  });

  it("rejects unknown top-level keys", async () => {
    for (const key of ["fix: x", "transform: {}", "id: x", "severity: error"]) {
      const text = `language: TypeScript\nrule: { pattern: foo }\n${key}\n`;
      const result = await Effect.runPromise(astGrep.decodeConfig(text).pipe(Effect.result));
      expect(result._tag, key).toBe("Failure");
    }
  });

  it("rejects patterns that do not parse, at any depth", async () => {
    const patterns = [
      "pattern: '{'",
      "pattern: '@@@@'",
      "all: [{ pattern: foo }, { not: { pattern: '{' } }]",
      "any: [{ inside: { has: { pattern: '@@@@' } } }]",
    ];

    for (const rule of patterns) {
      const text = `language: TypeScript\nrule:\n  ${rule}\n`;
      const result = await Effect.runPromise(astGrep.decodeConfig(text).pipe(Effect.result));
      expect(result._tag, rule).toBe("Failure");
    }

    const utils =
      "language: TypeScript\nrule: { kind: identifier }\nutils: { u: { pattern: '{' } }\n";

    const r = await Effect.runPromise(astGrep.decodeConfig(utils).pipe(Effect.result));
    expect(r._tag).toBe("Failure");
  });

  it("language limits which files a rule runs on; absent means both", async () => {
    const dir = mkdtempSync(join(tmpdir(), "trellis-astgrep-"));
    const ts = join(dir, "a.ts");
    const tsx = join(dir, "b.tsx");
    writeFileSync(ts, "export const a = new Date();\n");
    writeFileSync(tsx, "export const b = new Date();\n");
    const base = await loadRule(ruleDir);

    const withLang = (language: string): LoadedRule => ({
      ...base,
      message: { headline: "Headline.", fix: "do the fix.", body: "" },
      configText: Option.some(`${language}rule: { pattern: new Date() }\n`),
      baseline: Option.none(),
    });

    const files = async (rule: LoadedRule) =>
      (await Effect.runPromise(astGrep.run([rule], [ts, tsx], { root: "/" }))).map((v) => v.file);

    expect(await files(withLang("language: TypeScript\n"))).toEqual([ts]);
    expect(await files(withLang("language: Tsx\n"))).toEqual([tsx]);
    expect(await files(withLang(""))).toEqual([ts, tsx]);
  });

  it("accepts constraints and utils", async () => {
    const text = [
      "language: Tsx",
      "rule: { pattern: $A }",
      "constraints: { A: { kind: identifier } }",
      "utils: { u: { kind: identifier } }",
      "",
    ].join("\n");

    await Effect.runPromise(astGrep.decodeConfig(text));
  });

  it("RULES-02 gives byte-identical reports across 5 shuffled runs", async () => {
    const rule = await loadRule(ruleDir);
    const root = ruleDir;

    const files = [
      "fixtures/bad/a.ts",
      "fixtures/good/a.ts",
      "fixtures/bad/a.ts",
      "fixtures/good/a.ts",
    ].map((f) => join(root, f));

    const reports: string[] = [];

    for (let seed = 1; seed <= 5; seed++) {
      const report = await Effect.runPromise(
        provide(
          runRules(
            [{ ...rule, pkg: { ...rule.pkg, scope: { include: ["fixtures/**/*.ts"] } } }],
            shuffled(files, seed),
            { root },
          ),
        ),
      );

      reports.push(serializeReport(report));
    }

    expect(new Set(reports).size).toBe(1);
    expect(reports[0]).toContain('"file": "fixtures/bad/a.ts"');
    expect(reports[0]).toMatch(
      /"violations": \[\s+\{\s+"rule": "[^"]+",\s+"file": "fixtures\/bad\/a\.ts"/,
    );
    expect(reports[0]).toContain('"covered"');
    expect(reports[0]).toContain('"fixtures/good/a.ts"');
  });
});
