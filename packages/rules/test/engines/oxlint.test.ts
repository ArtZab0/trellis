import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Option, Path } from "effect";
import { ESLint, type Rule } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import {
  type Engine,
  Engines,
  type LoadedRule,
  loadRulePackage,
  makeEngines,
  runRules,
  serializeReport,
  testRule,
} from "../../src/index.js";
import { oxlintEngine } from "../../src/live/oxlint.js";
import { diskFs } from "./disk-fs.js";

const fixtures = join(fileURLToPath(new URL("..", import.meta.url)), "fixtures", "oxlint");
const plugins = [{ name: "probe", entry: join(fixtures, "plugin", "index.ts") }];

const make = (options: Parameters<typeof oxlintEngine>[0]): Promise<Engine> =>
  Effect.runPromise(
    oxlintEngine(options).pipe(Effect.provideService(FileSystem.FileSystem, diskFs)),
  );

const engine: Engine = await make({ plugins });

const run = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Engines | Path.Path>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, diskFs),
      Effect.provideService(Engines, new Map([[engine.id, engine]])),
      Effect.provide(Path.layer),
      Effect.result,
    ),
  );

const sample = async (): Promise<LoadedRule> => {
  const r = await run(loadRulePackage(join(fixtures, "no-foo")));

  if (r._tag !== "Success") throw new Error(`expected the sample rule to load: ${String(r)}`);

  return r.success;
};

const withConfig = (rule: LoadedRule, id: string, config: unknown): LoadedRule => ({
  ...rule,
  pkg: { ...rule.pkg, id },
  configText: Option.some(JSON.stringify(config)),
});

/** A scratch project with the bad fixture as `src/a.ts`. */
const project = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "trellis-oxlint-test-"));
  mkdirSync(join(dir, "src"));
  cpSync(join(fixtures, "no-foo", "fixtures", "bad", "a.ts"), join(dir, "src", "a.ts"));

  return dir;
};

const runEngine = (rules: LoadedRule[], files: string[], root: string, e: Engine = engine) =>
  Effect.runPromise(Effect.result(e.run(rules, files, { root })));

const decode = (text: string) => Effect.runPromise(Effect.result(engine.decodeConfig(text)));

describe("oxlint engine", { timeout: 60_000 }, () => {
  it("passes testRule for the sample plugin rule", async () => {
    const r = await run(testRule(await sample()));

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success).toEqual({ rule: "no-foo", passed: true, failures: [] });
  });

  it("maps findings to 1-based positions under the Trellis rule id, sorted", async () => {
    const root = project();
    const rule = await sample();
    const file = join(root, "src", "a.ts");
    const r = await runEngine([rule], [file, join(root, "ignored.json")], root);

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success).toEqual([
      { rule: "no-foo", file, line: 1, col: 14, message: "" },
      { rule: "no-foo", file, line: 2, col: 20, message: "" },
    ]);
  });

  it("keeps root-relative file names as given", async () => {
    const root = project();
    const r = await runEngine([await sample()], ["src/a.ts"], root);

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.map((v) => v.file)).toEqual(["src/a.ts", "src/a.ts"]);
  });

  it("runs a built-in oxlint rule from its config, and nothing else", async () => {
    const root = project();
    writeFileSync(join(root, "src", "b.ts"), "debugger;\nif (1 == 2) {}\n");
    const rule = withConfig(await sample(), "eq", { rules: { eqeqeq: ["error", "always"] } });
    const r = await runEngine([rule], ["src/b.ts"], root);

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success).toEqual([{ rule: "eq", file: "src/b.ts", line: 2, col: 7, message: "" }]);
  });

  it("ignores a .oxlintrc.json planted in the root", async () => {
    const root = project();
    writeFileSync(join(root, ".oxlintrc.json"), '{ "rules": { "no-debugger": "error" } }');
    writeFileSync(join(root, "src", ".oxlintrc.json"), '{ "rules": { "no-debugger": "error" } }');
    writeFileSync(join(root, "src", "c.ts"), "debugger;\nexport const baz = 1;\n");
    const r = await runEngine([await sample()], ["src/c.ts"], root);

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success).toEqual([]);
  });

  it("turns a syntax error into an EngineError", async () => {
    const root = project();
    writeFileSync(join(root, "src", "broken.ts"), "export const = ;\n");
    const r = await runEngine([await sample()], ["src/broken.ts"], root);

    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure).toMatchObject({ _tag: "EngineError", engine: "oxlint" });
    expect(r.failure.message).toContain("broken.ts");
  });

  it("turns a missing binary into an EngineError", async () => {
    const root = project();
    const missing = await make({ plugins, binary: join(root, "no-such-oxlint") });
    const r = await runEngine([await sample()], ["src/a.ts"], root, missing);

    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure).toMatchObject({ _tag: "EngineError", engine: "oxlint" });
  });

  it("fails on a missing input file", async () => {
    const root = project();
    const r = await runEngine([await sample()], ["src/nope.ts"], root);

    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure).toMatchObject({ _tag: "EngineError", engine: "oxlint" });
    expect(r.failure.message).toContain("src/nope.ts");
  });

  it("fails with a clear message when oxlint times out", async () => {
    const root = project();
    const slow = await make({ plugins, timeoutMs: 1 });
    const r = await runEngine([await sample()], ["src/a.ts"], root, slow);

    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure.message).toContain("timed out after 1 ms");
  });

  it("caps error messages and hides paths outside the root", async () => {
    const root = project();
    writeFileSync(join(root, "src", "broken.ts"), `export const = ${"x ".repeat(400)};\n`);
    const r = await runEngine([await sample()], ["src/broken.ts"], root);

    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure.message.length).toBeLessThanOrEqual(300);
    expect(r.failure.message).not.toContain(tmpdir());
  });

  it("enables built-in plugin scopes that are off by default (import/no-default-export)", async () => {
    const root = project();
    writeFileSync(join(root, "src", "d.ts"), "const x = 1;\nexport default x;\n");

    const rule = withConfig(await sample(), "no-default", {
      rules: { "import/no-default-export": ["error"] },
    });

    const r = await runEngine([rule], ["src/d.ts"], root);

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.map((v) => [v.rule, v.line])).toEqual([["no-default", 2]]);
  });

  it("reports UTF-16 columns, like ESLint, after multi-byte characters", async () => {
    const root = project();
    const text = 'export const s = "é😀"; export const foo = 1;\n';
    writeFileSync(join(root, "src", "u.ts"), text);
    const r = await runEngine([await sample()], ["src/u.ts"], root);

    if (r._tag !== "Success") throw new Error("expected success");

    const linter = new ESLint({
      cwd: "/",
      overrideConfigFile: true,
      overrideConfig: [
        {
          files: ["**/*.ts"],
          languageOptions: { parser: tseslint.parser },
          plugins: {
            t: {
              rules: {
                foo: {
                  create: (ctx: Rule.RuleContext) => ({
                    Identifier: (node: Rule.Node) => {
                      if ("name" in node && node.name === "foo") ctx.report({ node, message: "x" });
                    },
                  }),
                },
              },
            },
          },
          rules: { "t/foo": "error" },
        },
      ],
    });

    const [res] = await linter.lintText(text, { filePath: join(root, "src", "u.ts") });
    expect(r.success.map((v) => v.col)).toEqual([38]);
    expect(res?.messages.map((m) => m.column)).toEqual([38]);
  });

  it("RULES-08: the report is byte-identical across 5 runs", async () => {
    const root = project();
    writeFileSync(join(root, "src", "b.ts"), "export const foo = foo;\n");
    const files = [join(root, "src", "b.ts"), join(root, "src", "a.ts")];
    const out: string[] = [];

    for (let i = 0; i < 5; i++) {
      const rule = await sample();
      const order = i % 2 === 0 ? files : [...files].reverse();
      const report = await run(runRules([rule], order, { root }));

      if (report._tag !== "Success") throw new Error("expected success");
      out.push(serializeReport(report.success));
    }

    expect(new Set(out).size).toBe(1);
    expect(out[0]).toContain("no-foo");
  });

  it("registers in the engines layer", async () => {
    const layer = makeEngines({ plugins });

    const ids = await Effect.runPromise(
      Effect.gen(function* () {
        return [...(yield* Engines).keys()];
      }).pipe(Effect.provide(layer), Effect.provideService(FileSystem.FileSystem, diskFs)),
    );

    expect(ids).toContain("oxlint");
  });
});

describe("oxlint config decoding", () => {
  it("accepts rules from registered plugins and built-in scopes", async () => {
    const ok =
      '{"rules":{"probe/no-foo":["error"],"eqeqeq":["warn","always"],"typescript/no-explicit-any":[2]}}';

    expect((await decode(ok))._tag).toBe("Success");
  });

  it.each([
    ["not JSON", "{"],
    ["no rules key", "{}"],
    ["empty rules", '{"rules":{}}'],
    ["extra key", '{"rules":{"eqeqeq":["error"]},"categories":{}}'],
    ["jsPlugins", '{"rules":{"eqeqeq":["error"]},"jsPlugins":["./evil.js"]}'],
    ["plugins", '{"rules":{"eqeqeq":["error"]},"plugins":["react"]}'],
    ["severity off", '{"rules":{"eqeqeq":["off"]}}'],
    ["severity 0", '{"rules":{"eqeqeq":[0]}}'],
    ["no severity", '{"rules":{"eqeqeq":[]}}'],
    ["bad severity", '{"rules":{"eqeqeq":["loud"]}}'],
    ["unregistered plugin", '{"rules":{"evil/rule":["error"]}}'],
  ])("rejects %s", async (_name, text) => {
    const r = await decode(text);

    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure._tag).toBe("EngineConfigError");
  });
});
