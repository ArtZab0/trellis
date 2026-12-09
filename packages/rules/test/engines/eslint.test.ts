import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Option, Path, PlatformError } from "effect";
import { describe, expect, it } from "vitest";
import { eslintEngine } from "../../src/engines/eslint.js";
import {
  Engines,
  loadRulePackage,
  type LoadedRule,
  runRules,
  serializeReport,
  testRule,
} from "../../src/index.js";

const fixtures = join(fileURLToPath(new URL("..", import.meta.url)), "fixtures");

const notFound = (method: string, path: string) =>
  PlatformError.systemError({
    _tag: "NotFound",
    module: "FileSystem",
    method,
    description: "not found",
    pathOrDescriptor: path,
  });

/** The real disk, read-only, behind the FileSystem service. */
const diskFs = FileSystem.makeNoop({
  exists: (path) => Effect.succeed(existsSync(path)),
  readFileString: (path) =>
    existsSync(path)
      ? Effect.succeed(readFileSync(path, "utf8"))
      : Effect.fail(notFound("readFileString", path)),
  stat: (path) =>
    existsSync(path)
      ? Effect.succeed(
          statSync(path).isDirectory() ? { type: "Directory" as const } : { type: "File" as const },
        ).pipe(Effect.map((info) => ({ ...FileSystem.makeNoop({}), ...info }) as never))
      : Effect.fail(notFound("stat", path)),
  readDirectory: (path) =>
    existsSync(path)
      ? Effect.succeed(readdirSync(path, { encoding: "utf8" }))
      : Effect.fail(notFound("readDirectory", path)),
});

const engine = await Effect.runPromise(
  eslintEngine.pipe(Effect.provideService(FileSystem.FileSystem, diskFs)),
);

const run = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Engines | Path.Path>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, diskFs),
      Effect.provideService(Engines, new Map([[engine.id, engine]])),
      Effect.provide(Path.layer),
      Effect.result,
    ),
  );

const load = (...path: string[]) => run(loadRulePackage(join(fixtures, ...path)));

const sample = async (): Promise<LoadedRule> => {
  const r = await load("engines", "no-explicit-any");
  if (r._tag !== "Success")
    throw new Error(`expected the sample rule to load: ${String(r.failure)}`);
  return r.success;
};

describe("eslint engine", () => {
  it("passes testRule for the typescript-eslint no-explicit-any sample", async () => {
    const r = await run(testRule(await sample()));
    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success).toEqual({ rule: "no-explicit-any", passed: true, failures: [] });
  });

  it("reports every finding under the Trellis rule id with 1-based positions", async () => {
    const rule = await sample();
    const file = join(rule.dir, "fixtures/bad/a.ts");
    const r = await run(Effect.suspend(() => engine.run([rule], [file])));
    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.map((v) => [v.rule, v.line, v.col])).toEqual([
      ["no-explicit-any", 1, 17],
      ["no-explicit-any", 2, 22],
    ]);
  });

  it("rejects a rule id that is not built in, at load time", async () => {
    const r = await load("engines-broken", "bad-eslint-config");
    if (r._tag !== "Failure") throw new Error("expected failure");
    expect(r.failure).toMatchObject({ _tag: "RuleLoadError", reason: "invalid-config" });
    expect(r.failure.message).toContain("no-such-rule");
  });

  it.each([
    ["not JSON", "{"],
    ["no rules key", "{}"],
    ["extra key", '{"rules":{"eqeqeq":["error"]},"plugins":[]}'],
    ["empty rules", '{"rules":{}}'],
    ["no severity", '{"rules":{"eqeqeq":[]}}'],
    ["bad severity", '{"rules":{"eqeqeq":["loud"]}}'],
    ["unknown typescript-eslint rule", '{"rules":{"@typescript-eslint/nope":["error"]}}'],
    ["invalid options", '{"rules":{"eqeqeq":["error","bogus"]}}'],
    ["plugin rule", '{"rules":{"import/no-cycle":["error"]}}'],
  ])("decodeConfig rejects %s", async (_name, text) => {
    const r = await Effect.runPromise(engine.decodeConfig(text).pipe(Effect.result));
    expect(r._tag).toBe("Failure");
  });

  it("decodeConfig accepts built-in rules with options", async () => {
    const text = '{"rules":{"eqeqeq":["error","always"],"@typescript-eslint/no-explicit-any":[2]}}';
    const r = await Effect.runPromise(engine.decodeConfig(text).pipe(Effect.result));
    expect(r._tag).toBe("Success");
  });

  it("RULES-02 gives byte-identical report JSON across 5 runs with shuffled file order", async () => {
    const rule = await sample();
    const files = ["fixtures/bad/a.ts", "fixtures/good/a.ts"].map((f) => join(rule.dir, f));
    const orders = [files, [...files].reverse(), files, [...files].reverse(), files];
    const outputs: string[] = [];
    for (const order of orders) {
      const r = await run(
        runRules([rule], order, { root: rule.dir }).pipe(
          Effect.map((report) => serializeReport(report)),
        ),
      );
      if (r._tag !== "Success") throw new Error("expected success");
      outputs.push(r.success);
    }
    expect(new Set(outputs).size).toBe(1);
    expect(outputs[0]).toContain('"file": "fixtures/bad/a.ts"');
    expect(Option.isNone(rule.configText)).toBe(false);
  });
});
