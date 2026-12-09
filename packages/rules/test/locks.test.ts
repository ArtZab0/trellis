import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, PlatformError } from "effect";
import { describe, expect, it } from "vitest";
import {
  type Engine,
  Engines,
  loadRulePackage,
  loadRules,
  lockedRuleIds,
  type RuleLoadError,
} from "../src/index.js";

const fixtures = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures");

const notFound = (path: string, method: string) =>
  PlatformError.systemError({
    _tag: "NotFound",
    module: "FileSystem",
    method,
    description: "not found",
    pathOrDescriptor: path,
  });

const diskFs = FileSystem.makeNoop({
  exists: (path) => Effect.succeed(existsSync(path)),
  readFileString: (path) =>
    existsSync(path)
      ? Effect.succeed(readFileSync(path, "utf8"))
      : Effect.fail(notFound(path, "readFileString")),
  readDirectory: (path) => Effect.sync(() => readdirSync(path)),
  stat: (path) =>
    existsSync(path)
      ? Effect.succeed({
          type: statSync(path).isDirectory() ? "Directory" : "File",
        } as unknown as FileSystem.File.Info)
      : Effect.fail(notFound(path, "stat")),
});

const anyEngine: Engine = {
  id: "eslint",
  decodeConfig: () => Effect.void,
  run: () => Effect.succeed([]),
};

const run = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Engines>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, diskFs),
      Effect.provideService(Engines, new Map([[anyEngine.id, anyEngine]])),
      Effect.result,
    ),
  );

const include = '["**/*.{ts,tsx,mts,cts}"]';

/** A temp rules root holding `no-throw` renamed to `id`, with a replaced scope and extra yaml. */
const root = (id: string, scope = `{ include: ${include} }`, extra = "", config?: string) => {
  const parent = mkdtempSync(join(tmpdir(), "trellis-locks-"));
  const dir = join(parent, id);
  cpSync(join(fixtures, "valid/no-throw"), dir, { recursive: true });
  const yaml = readFileSync(join(dir, "rule.yaml"), "utf8")
    .replace("id: no-throw", `id: ${id}`)
    .replace(/scope: .*/, `scope: ${scope}`);
  const cfg = config === undefined ? "" : "config: config.json\n";
  writeFileSync(join(dir, "rule.yaml"), `${yaml}${cfg}${extra}`);
  if (config !== undefined) writeFileSync(join(dir, "config.json"), config);
  return parent;
};

const loadOne = (parent: string, id: string) => run(loadRulePackage(join(parent, id)));

const failure = async (result: ReturnType<typeof loadOne>): Promise<RuleLoadError> => {
  const r = await result;
  if (r._tag !== "Failure") throw new Error("expected a load failure");
  const e = r.failure;
  if (e._tag !== "RuleLoadError") throw new Error("expected RuleLoadError");
  return e;
};

describe("locked rules (RULES-05)", () => {
  it("lists exactly the two locked ids", () => {
    expect([...lockedRuleIds]).toEqual(["no-suppressions", "no-focused-tests"]);
  });

  it("a clean locked package loads", async () => {
    expect((await loadOne(root("no-suppressions"), "no-suppressions"))._tag).toBe("Success");
  });

  it("a clean locked package with a config without allow loads", async () => {
    const p = root("no-focused-tests", undefined, "", '{"rules":{}}');
    expect((await loadOne(p, "no-focused-tests"))._tag).toBe("Success");
  });

  it("an allow in the config is locked-rule", async () => {
    const p = root("no-suppressions", undefined, "", '{"check":"suppressions","allow":["x"]}');
    const e = await failure(loadOne(p, "no-suppressions"));
    expect(e).toMatchObject({ reason: "locked-rule", rule: "no-suppressions" });
    expect(e.message).toContain("allow");
    expect(e.fix).toContain("allow");
  });

  it("a scope.exclude is locked-rule", async () => {
    const p = root("no-focused-tests", `{ include: ${include}, exclude: ["a/**"] }`);
    const e = await failure(loadOne(p, "no-focused-tests"));
    expect(e).toMatchObject({ reason: "locked-rule", rule: "no-focused-tests" });
    expect(e.message).toContain("scope.exclude");
  });

  it("a different scope.include is locked-rule", async () => {
    const p = root("no-suppressions", '{ include: ["src/**/*.ts"] }');
    const e = await failure(loadOne(p, "no-suppressions"));
    expect(e).toMatchObject({ reason: "locked-rule", rule: "no-suppressions" });
    expect(e.message).toContain("scope.include");
  });

  it("a baseline is locked-rule", async () => {
    const p = root("no-suppressions", undefined, "baseline: baseline.json\n");
    const e = await failure(loadOne(p, "no-suppressions"));
    expect(e).toMatchObject({ reason: "locked-rule", rule: "no-suppressions" });
    expect(e.message).toContain("baseline");
  });

  it("an unlocked rule may use exclude, another include and allow", async () => {
    const p = root(
      "no-throw",
      '{ include: ["src/**/*.ts"], exclude: ["a/**"] }',
      "",
      '{"allow":1}',
    );
    expect((await loadOne(p, "no-throw"))._tag).toBe("Success");
  });

  it("a second package using a locked id, from another dir, is locked-rule", async () => {
    const a = root("no-suppressions");
    const b = root("no-suppressions");
    const r = await run(loadRules([a, b]));
    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.rules).toEqual([]);
    expect(r.success.errors).toHaveLength(1);
    expect(r.success.errors[0]).toMatchObject({ reason: "locked-rule", rule: "no-suppressions" });
    expect(r.success.errors[0]?.message).toContain(a);
    expect(r.success.errors[0]?.message).toContain(b);
  });
});

describe("loadRules duplicate ids", () => {
  it("rejects the same id in two dirs as duplicate-id naming both paths", async () => {
    const a = root("no-throw");
    const b = root("no-throw");
    const r = await run(loadRules([a, b]));
    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.rules).toEqual([]);
    expect(r.success.errors).toHaveLength(1);
    expect(r.success.errors[0]).toMatchObject({ reason: "duplicate-id", rule: "no-throw" });
    expect(r.success.errors[0]?.message).toContain(join(a, "no-throw"));
    expect(r.success.errors[0]?.message).toContain(join(b, "no-throw"));
  });

  it("distinct ids across dirs load fine", async () => {
    const r = await run(loadRules([root("no-throw"), root("no-suppressions")]));
    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.rules).toHaveLength(2);
    expect(r.success.errors).toEqual([]);
  });
});
