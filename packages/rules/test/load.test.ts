import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Option, PlatformError } from "effect";
import { describe, expect, it } from "vitest";
import {
  type Engine,
  EngineConfigError,
  Engines,
  loadRulePackage,
  loadRules,
  RuleLoadError,
} from "../src/index.js";

const fixtures = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures");

/** The real disk, read-only, behind the FileSystem service. */
const diskFs = FileSystem.makeNoop({
  exists: (path) => Effect.succeed(existsSync(path)),
  readFileString: (path) =>
    existsSync(path)
      ? Effect.succeed(readFileSync(path, "utf8"))
      : Effect.fail(
          PlatformError.systemError({
            _tag: "NotFound",
            module: "FileSystem",
            method: "readFileString",
            description: "File not found",
            pathOrDescriptor: path,
          }),
        ),
  stat: (path) =>
    Effect.try({
      try: () => {
        const st = statSync(path);

        return {
          type: st.isFile() ? "File" : st.isDirectory() ? "Directory" : "Unknown",
        } as unknown as FileSystem.File.Info;
      },
      catch: () =>
        PlatformError.systemError({
          _tag: "NotFound",
          module: "FileSystem",
          method: "stat",
          description: "stat failed",
          pathOrDescriptor: path,
        }),
    }),
  readDirectory: (path, options) =>
    Effect.try({
      try: () => readdirSync(path, { recursive: options?.recursive ?? false, encoding: "utf8" }),
      catch: () =>
        PlatformError.systemError({
          _tag: "BadResource",
          module: "FileSystem",
          method: "readDirectory",
          description: "Cannot read directory",
          pathOrDescriptor: path,
        }),
    }),
});

/** An engine whose config must be a JSON object. */
const jsonEngine: Engine = {
  id: "eslint",
  decodeConfig: (text) =>
    Effect.try({
      try: () => {
        if (typeof JSON.parse(text) !== "object") throw new Error("not an object");
      },
      catch: (e) => new EngineConfigError({ message: String(e) }),
    }),
  run: () => Effect.succeed([]),
};

/** The disk, except that listing a directory named `locked` is refused (what mode 000 does to a non-root user). */
const lockedFs: FileSystem.FileSystem = {
  ...diskFs,
  readDirectory: (path, options) =>
    path.endsWith("/locked")
      ? Effect.fail(
          PlatformError.systemError({
            _tag: "PermissionDenied",
            module: "FileSystem",
            method: "readDirectory",
            description: "Permission denied",
            pathOrDescriptor: path,
          }),
        )
      : diskFs.readDirectory(path, options),
};

const run = <A, E>(
  effect: Effect.Effect<A, E, FileSystem.FileSystem | Engines>,
  fs: FileSystem.FileSystem = diskFs,
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Engines, new Map([[jsonEngine.id, jsonEngine]])),
      Effect.result,
    ),
  );

const load = (...path: string[]) => run(loadRulePackage(join(fixtures, ...path)));

/** Copy of the valid `no-throw` rule in a temp dir with `bad/` or `good/` left empty. */
const withEmpty = (which: "bad" | "good"): string => {
  const dir = join(mkdtempSync(join(tmpdir(), "trellis-rules-")), "no-throw");
  cpSync(join(fixtures, "valid/no-throw"), dir, { recursive: true });
  const target = join(dir, "fixtures", which);
  rmSync(target, { recursive: true });
  cpSync(join(fixtures, "valid/no-throw/fixtures/good"), target, { recursive: true });

  for (const name of readdirSync(target)) rmSync(join(target, name), { recursive: true });

  return dir;
};

const unreadableCase = (): string => {
  const dir = withEmpty("bad");
  writeFileSync(join(dir, "fixtures/bad/ok.ts"), "x");

  return dir;
};

const failure = async (result: ReturnType<typeof load>) => {
  const r = await result;

  if (r._tag !== "Failure") throw new Error("expected a load failure");

  return r.failure;
};

describe("loadRulePackage", () => {
  it("loads a valid package with sorted, nested, relative fixture paths", async () => {
    const r = await load("valid/no-throw");
    expect(r._tag).toBe("Success");

    if (r._tag !== "Success") return;
    expect(r.success.pkg.id).toBe("no-throw");
    expect(r.success.configText).toEqual(Option.none());
    expect(r.success.fixtures.bad).toEqual(["fixtures/bad/a.ts", "fixtures/bad/nested/b.ts"]);
    expect(r.success.fixtures.good).toEqual(["fixtures/good/a.ts"]);
  });

  it("RULES-03 no bad/ directory", async () => {
    const e = await failure(load("broken/no-bad"));
    expect(e).toBeInstanceOf(RuleLoadError);
    expect(e).toMatchObject({ reason: "missing-fixtures", rule: "no-bad" });
    expect(e.fix).toContain("add at least one fixture file under");
    expect(e.path).toMatch(/no-bad\/fixtures\/bad$/);
  });

  it("RULES-03 no good/ directory", async () => {
    const e = await failure(load("broken/no-good"));
    expect(e).toMatchObject({ reason: "missing-fixtures", rule: "no-good" });
    expect(e.path).toMatch(/no-good\/fixtures\/good$/);
  });

  it("RULES-03 empty bad/ directory", async () => {
    const e = await failure(run(loadRulePackage(withEmpty("bad"))));
    expect(e).toMatchObject({ reason: "empty-fixtures", rule: "no-throw" });
    expect(e.fix).toContain("Add at least one fixture file under");
    expect(e.path).toMatch(/fixtures\/bad$/);
  });

  it("RULES-03 empty good/ directory", async () => {
    const e = await failure(run(loadRulePackage(withEmpty("good"))));
    expect(e).toMatchObject({ reason: "empty-fixtures", rule: "no-throw" });
    expect(e.path).toMatch(/fixtures\/good$/);
  });

  it("a broken symlink among the fixtures is unreadable, not a fixture file", async () => {
    const dir = unreadableCase();
    symlinkSync(join(dir, "nowhere"), join(dir, "fixtures/bad/dangling.ts"));
    const e = await failure(run(loadRulePackage(dir)));
    expect(e).toMatchObject({ reason: "unreadable-fixtures", rule: "no-throw" });
    expect(e.path).toMatch(/fixtures\/bad\/dangling\.ts$/);
    expect(e.fix).not.toBe("");
  });

  it("an unreadable subdirectory is unreadable-fixtures", async () => {
    const dir = unreadableCase();
    mkdirSync(join(dir, "fixtures/bad/locked"));
    const e = await failure(run(loadRulePackage(dir), lockedFs));
    expect(e).toMatchObject({ reason: "unreadable-fixtures", rule: "no-throw" });
    expect(e.path).toMatch(/fixtures\/bad\/locked$/);
  });

  it("a rule.yaml schema error is core's LoadError with file and fix", async () => {
    const e = await failure(load("broken/bad-schema"));
    expect(e).toMatchObject({ _tag: "InvalidContract" });
    expect(e).toHaveProperty("file");
    expect(e).toHaveProperty("fix");
  });

  it("an empty scope.include is a schema error, so the rule can't silently never run", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "trellis-rules-")), "no-throw");
    cpSync(join(fixtures, "valid/no-throw"), dir, { recursive: true });

    const yaml = readFileSync(join(dir, "rule.yaml"), "utf8").replace(
      'scope: { include: ["src/**/*.ts"] }',
      "scope: { include: [] }",
    );

    writeFileSync(join(dir, "rule.yaml"), yaml);
    const e = await failure(run(loadRulePackage(dir)));
    expect(e).toMatchObject({ _tag: "InvalidContract" });
  });

  it("a missing message file is a load error", async () => {
    const e = await failure(load("broken/no-message"));
    expect(e).toMatchObject({ reason: "missing-message", rule: "no-message" });
    expect(e.path).toMatch(/no-message\/message\.md$/);
  });

  it("RULES-06 parses message.md into headline, fix and body", async () => {
    const dir = withMessage(
      "Do not use\n`any`.\n\nWhy: it hides bugs.\n\nFix: use `unknown`,\nthen decode.\n\nSee ADR-0002.\n",
    );

    const r = await run(loadRulePackage(dir));

    if (r._tag !== "Success") throw new Error("expected a loaded rule");
    expect(r.success.message).toEqual({
      headline: "Do not use `any`.",
      fix: "use `unknown`, then decode.",
      body: "Why: it hides bugs.\n\nSee ADR-0002.",
    });
  });

  it.each([
    ["no Fix: paragraph", "Do not do that.\n"],
    ["an empty Fix:", "Do not do that.\n\nFix:\n"],
    ["no headline before Fix:", "Fix: do this.\n"],
    ["an empty file", ""],
  ])("RULES-06 message.md with %s is missing-fix", async (_name, text) => {
    const e = await failure(run(loadRulePackage(withMessage(text))));
    expect(e).toMatchObject({ reason: "missing-fix", rule: "no-throw" });
    expect(e.path).toMatch(/no-throw\/message\.md$/);
    expect(e.fix).toContain("Fix:");
  });

  it.each([
    ["CRLF line endings", "Do not use\r\n`any`.\r\n\r\nFix: use `unknown`.\r\n"],
    ["a bold Fix:", "# Do not use `any`.\n\n**Fix:** use `unknown`.\n"],
    ["a bold Fix: with the colon outside", "## Do not use `any`.\n\n**Fix**: use `unknown`.\n"],
  ])("RULES-06 parses %s", async (_name, text) => {
    const r = await run(loadRulePackage(withMessage(text)));

    if (r._tag !== "Success") throw new Error("expected a loaded rule");
    expect(r.success.message.headline).toBe("Do not use `any`.");
    expect(r.success.message.fix).toBe("use `unknown`.");
  });

  it.each([
    [
      "two Fix: paragraphs",
      "Headline.\n\nFix: one.\n\nFix: two.\n",
      "more than one Fix: paragraph",
    ],
    ["a Fix: first paragraph", "Fix: do this.\n\nMore.\n", "headline is missing"],
    ["a list-item near miss", "Headline.\n\n- Fix: do this.\n", '"- Fix: do this."'],
    ["a quote near miss", "Headline.\n\n> Fix: do this.\n", '"> Fix: do this."'],
    ["a spaced near miss", "Headline.\n\nFix : do this.\n", '"Fix : do this."'],
  ])("RULES-06 message.md with %s names the problem", async (_name, text, said) => {
    const e = await failure(run(loadRulePackage(withMessage(text))));
    expect(e).toMatchObject({ reason: "missing-fix" });
    expect(e.message).toContain(said);
  });

  it("a directory name different from the id is a load error", async () => {
    const e = await failure(load("broken/wrong-dir"));
    expect(e).toMatchObject({ reason: "id-mismatch", rule: "other-id" });
  });
});

/** Copy of `no-throw` whose message.md holds `text`. */
const withMessage = (text: string): string => {
  const dir = join(mkdtempSync(join(tmpdir(), "trellis-rules-")), "no-throw");
  cpSync(join(fixtures, "valid/no-throw"), dir, { recursive: true });
  writeFileSync(join(dir, "message.md"), text);

  return dir;
};

/** Copy of `no-throw` whose manifest points `config` at `config.json` holding `text` (if given). */
const withConfig = (text: string | undefined, engine = "eslint"): string => {
  const dir = join(mkdtempSync(join(tmpdir(), "trellis-rules-")), "no-throw");
  cpSync(join(fixtures, "valid/no-throw"), dir, { recursive: true });

  const yaml = readFileSync(join(dir, "rule.yaml"), "utf8").replace(
    "engine: eslint",
    `engine: ${engine}`,
  );

  writeFileSync(join(dir, "rule.yaml"), `${yaml}config: config.json\n`);

  if (text !== undefined) writeFileSync(join(dir, "config.json"), text);

  return dir;
};

describe("loadRulePackage config", () => {
  it("accepts a config the engine decodes", async () => {
    const r = await run(loadRulePackage(withConfig('{"rules":{}}')));
    expect(r._tag).toBe("Success");

    if (r._tag === "Success") {
      expect(r.success.pkg.config).toBe("config.json");
      expect(r.success.configText).toEqual(Option.some('{"rules":{}}'));
    }
  });

  it("a missing config file is invalid-config with a fix", async () => {
    const e = await failure(run(loadRulePackage(withConfig(undefined))));
    expect(e).toMatchObject({ reason: "invalid-config", rule: "no-throw" });
    expect(e.path).toMatch(/config\.json$/);
    expect(e.message).toContain("does not exist");
    expect(e.fix).not.toBe("");
  });

  it("a config the engine rejects is invalid-config carrying the engine's message", async () => {
    const e = await failure(run(loadRulePackage(withConfig("{nope"))));
    expect(e).toMatchObject({ reason: "invalid-config", rule: "no-throw" });
    expect(e.message).toContain("is invalid for engine eslint");
    expect(e.fix).toContain("config.json");
  });

  it("does not decode when the engine is not registered", async () => {
    const r = await run(loadRulePackage(withConfig("{nope", "trellis")));
    expect(r._tag).toBe("Success");
  });

  it("loadRules collects an invalid-config error like any other", async () => {
    const dir = withConfig("{nope");
    const parent = dir.replace(/\/no-throw$/, "");
    const r = await run(loadRules([parent]));

    if (r._tag !== "Success") throw new Error("expected success");
    expect(r.success.rules).toEqual([]);
    expect(r.success.errors).toHaveLength(1);
  });
});

describe("loadRules", () => {
  it("returns every good package, sorted, and collects every error", async () => {
    const r = await run(
      loadRules([join(fixtures, "valid"), join(fixtures, "broken"), join(fixtures, "absent")]),
    );

    expect(r._tag).toBe("Success");

    if (r._tag !== "Success") return;
    expect(r.success.rules.map((x) => x.pkg.id)).toEqual(["another-rule", "no-throw"]);
    expect(r.success.errors).toHaveLength(5);
  });
});
