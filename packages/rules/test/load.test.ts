import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  chmodSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, PlatformError } from "effect";
import { describe, expect, it } from "vitest";
import { loadRulePackage, loadRules, RuleLoadError } from "../src/index.js";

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

const run = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem>) =>
  Effect.runPromise(
    Effect.provideService(effect, FileSystem.FileSystem, diskFs).pipe(Effect.result),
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

  it.skipIf(process.getuid?.() === 0)(
    "an unreadable subdirectory is unreadable-fixtures",
    async () => {
      const dir = unreadableCase();
      const sub = join(dir, "fixtures/bad/locked");
      mkdirSync(sub);
      chmodSync(sub, 0o000);
      try {
        const e = await failure(run(loadRulePackage(dir)));
        expect(e).toMatchObject({ reason: "unreadable-fixtures", rule: "no-throw" });
        expect(e.path).toMatch(/fixtures\/bad\/locked$/);
      } finally {
        chmodSync(sub, 0o700);
      }
    },
  );

  it("a rule.yaml schema error is core's LoadError with file and fix", async () => {
    const e = await failure(load("broken/bad-schema"));
    expect(e).toMatchObject({ _tag: "InvalidContract" });
    expect(e).toHaveProperty("file");
    expect(e).toHaveProperty("fix");
  });

  it("a missing message file is a load error", async () => {
    const e = await failure(load("broken/no-message"));
    expect(e).toMatchObject({ reason: "missing-message", rule: "no-message" });
    expect(e.path).toMatch(/no-message\/message\.md$/);
  });

  it("a directory name different from the id is a load error", async () => {
    const e = await failure(load("broken/wrong-dir"));
    expect(e).toMatchObject({ reason: "id-mismatch", rule: "other-id" });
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
