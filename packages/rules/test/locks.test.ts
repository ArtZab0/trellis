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
import { Effect, FileSystem, Option, PlatformError } from "effect";
import { describe, expect, it } from "vitest";
import {
  configHash,
  type Engine,
  Engines,
  loadRulePackage,
  loadRules,
  lockedRuleIds,
  lockedSpecs,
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
const canon = (id: string) => readFileSync(join(fixtures, "locked", id, "config.json"), "utf8");

const baseYaml = (id: string): string => {
  const spec = lockedSpecs.get(id);
  const [engine, kind] = spec === undefined ? ["eslint", "api-ban"] : [spec.engine, spec.kind];

  return `version: 1\nid: ${id}\nkind: ${kind}\nengine: ${engine}\nscope: { include: ${include} }\ntier: 1\nmessage: message.md\nfixtures: { bad: fixtures/bad, good: fixtures/good }\n`;
};

interface Opts {
  /** Edits the manifest text. */
  readonly yaml?: (y: string) => string;
  /** Config text; `null` omits `config`. Defaults to the canonical config of a locked id. */
  readonly config?: string | null;
}

/** A temp rules root holding a package `id` built from the canonical manifest and config. */
const root = (id: string, o: Opts = {}) => {
  const parent = mkdtempSync(join(tmpdir(), "trellis-locks-"));
  const dir = join(parent, id);
  cpSync(join(fixtures, "valid/no-throw"), dir, { recursive: true });

  const config =
    o.config === undefined ? canon(lockedSpecs.has(id) ? id : "no-suppressions") : o.config;

  const yaml = `${baseYaml(id)}${config === null ? "" : "config: config.json\n"}`;
  writeFileSync(join(dir, "rule.yaml"), (o.yaml ?? ((y) => y))(yaml));

  if (config !== null) writeFileSync(join(dir, "config.json"), config);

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

const lockedFailure = async (id: string, o: Opts, text: string) => {
  const e = await failure(loadOne(root(id, o), id));
  expect(e).toMatchObject({ reason: "locked-rule", rule: id });
  expect(e.message).toContain(text);
  expect(e.fix).not.toBe("");

  return e;
};

const differs = "config differs from the canonical config";

describe("locked rules (RULES-05)", () => {
  it("lists exactly the two locked ids", () => {
    expect([...lockedRuleIds]).toEqual(["no-suppressions", "no-focused-tests"]);
  });

  it("the recorded hashes are those of the canonical config fixtures", () => {
    for (const id of lockedRuleIds) {
      expect(configHash(canon(id))).toEqual(Option.some(lockedSpecs.get(id)?.configSha256));
    }
  });

  it("the hash ignores key order and whitespace", () => {
    expect(configHash('{ "b": [1, {"d":1,"c":2}], "a": 1 }')).toEqual(
      configHash('{"a":1,"b":[1,{"c":2,"d":1}]}'),
    );
  });

  it.each(["no-suppressions", "no-focused-tests"])("the canonical %s loads", async (id) => {
    expect((await loadOne(root(id), id))._tag).toBe("Success");
  });

  it("the canonical config reformatted still loads", async () => {
    const config = `${JSON.stringify(JSON.parse(canon("no-suppressions")), null, 8)}\n`;
    const p = root("no-suppressions", { config });
    expect((await loadOne(p, "no-suppressions"))._tag).toBe("Success");
  });

  it("an allow in the config is locked-rule via the hash", async () => {
    const config = '{"check":"suppressions","allow":["x"]}';
    await lockedFailure("no-suppressions", { config }, differs);
  });

  it("an escaped allow key is locked-rule via the hash", async () => {
    const config = '{"check":"suppressions","\\u0061llow":["x"]}';
    await lockedFailure("no-suppressions", { config }, differs);
  });

  it("another check is locked-rule", async () => {
    await lockedFailure("no-suppressions", { config: '{"check":"comments"}' }, differs);
  });

  it("allow: text in a string is no false positive: the hash decides", async () => {
    const config = canon("no-focused-tests").replace("a test is", "allow: a test is");
    await lockedFailure("no-focused-tests", { config }, differs);
    expect((await loadOne(root("no-focused-tests"), "no-focused-tests"))._tag).toBe("Success");
  });

  it("a missing config is locked-rule", async () => {
    await lockedFailure("no-suppressions", { config: null }, "config is missing");
  });

  it("a scope.exclude is locked-rule", async () => {
    const yaml = (y: string) =>
      y.replace(/scope: .*/, `scope: { include: ${include}, exclude: ["a/**"] }`);

    await lockedFailure("no-focused-tests", { yaml }, "scope.exclude");
  });

  it("a baseline is locked-rule", async () => {
    const yaml = (y: string) => `${y}baseline: baseline.json\n`;
    await lockedFailure("no-suppressions", { yaml }, "baseline");
  });

  it("a different scope.include is locked-rule", async () => {
    const yaml = (y: string) => y.replace(/scope: .*/, 'scope: { include: ["src/**/*.ts"] }');
    await lockedFailure("no-suppressions", { yaml }, "scope.include");
  });

  it("an engine switch is locked-rule", async () => {
    const yaml = (y: string) => y.replace("engine: trellis", "engine: eslint");
    await lockedFailure("no-suppressions", { yaml }, "engine");
  });

  it("a kind change is locked-rule", async () => {
    const yaml = (y: string) => y.replace("kind: structure", "kind: comment");
    await lockedFailure("no-suppressions", { yaml }, "kind");
  });

  it("a tier change is locked-rule", async () => {
    const yaml = (y: string) => y.replace("tier: 1", "tier: 3");
    await lockedFailure("no-suppressions", { yaml }, "tier");
  });

  it("an unlocked rule is not constrained", async () => {
    const yaml = (y: string) =>
      y.replace(/scope: .*/, 'scope: { include: ["src/**/*.ts"], exclude: ["a/**"] }');

    const p = root("no-throw", { yaml, config: '{"allow":1}' });
    expect((await loadOne(p, "no-throw"))._tag).toBe("Success");
  });

  it("a second package using a locked id is locked-rule, naming both sorted paths", async () => {
    const a = root("no-suppressions");
    const b = root("no-suppressions");

    const [first, second] = [join(a, "no-suppressions"), join(b, "no-suppressions")].sort() as [
      string,
      string,
    ];

    const r = await run(loadRules([b, a]));

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.rules).toEqual([]);
    expect(r.success.errors).toHaveLength(1);
    expect(r.success.errors[0]).toMatchObject({ reason: "locked-rule", rule: "no-suppressions" });
    expect(r.success.errors[0]?.message).toContain(`${first} and ${second}`);
  });
});

describe("loadRules duplicate ids", () => {
  it("rejects the same id in two dirs as duplicate-id naming both sorted paths", async () => {
    const a = root("no-throw");
    const b = root("no-throw");
    const [first, second] = [join(a, "no-throw"), join(b, "no-throw")].sort() as [string, string];
    const r = await run(loadRules([b, a]));

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.rules).toEqual([]);
    expect(r.success.errors).toHaveLength(1);
    expect(r.success.errors[0]).toMatchObject({ reason: "duplicate-id", rule: "no-throw" });
    expect(r.success.errors[0]?.message).toContain(`${first} and ${second}`);
  });

  it("still detects the duplicate when one copy fails to load", async () => {
    const a = root("no-throw");
    const b = root("no-throw");
    writeFileSync(join(b, "no-throw", "message.md"), "");
    const r = await run(loadRules([a, b]));

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.rules).toEqual([]);
    const reasons = r.success.errors.map((e) => (e._tag === "RuleLoadError" ? e.reason : e._tag));
    expect(reasons).toContain("duplicate-id");
    expect(reasons).toContain("missing-fix");
  });

  it("distinct ids across dirs load fine", async () => {
    const r = await run(loadRules([root("no-throw"), root("no-suppressions")]));

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.rules).toHaveLength(2);
    expect(r.success.errors).toEqual([]);
  });
});
