import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Layer, Option, Path, Schema } from "effect";
import { engines, loadRules, lockedRuleIds, runRules, testRule } from "@trellis/rules";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { diskFs } from "./disk-fs.js";

const rulesDir = fileURLToPath(new URL("../rules", import.meta.url));
const ids = readdirSync(rulesDir).sort();

const fsLayer = Layer.succeed(FileSystem.FileSystem, diskFs);
const layer = Layer.mergeAll(engines.pipe(Layer.provide(fsLayer)), fsLayer, Path.layer);

const loadAll = Effect.gen(function* () {
  return yield* loadRules([rulesDir]);
}).pipe(Effect.provide(layer));

describe("stack-ts rule packages", () => {
  it("loads every package under rules/ with zero errors", async () => {
    const loaded = await Effect.runPromise(loadAll);
    expect(loaded.errors).toEqual([]);
    expect(loaded.rules.map((r) => r.pkg.id).sort()).toEqual(ids);
  });

  it("every locked rule id is present among the loaded packages", async () => {
    const loaded = await Effect.runPromise(loadAll);
    const present = loaded.rules.map((r) => r.pkg.id);
    expect(lockedRuleIds.filter((id) => !present.includes(id))).toEqual([]);
  });

  it("scope: only non-test files under src are checked", async () => {
    const root = mkdtempSync(join(tmpdir(), "stack-ts-scope-"));
    mkdirSync(join(root, "src"));
    mkdirSync(join(root, "test"));
    const body =
      'export const f = (x: unknown): void => { void (x as any); throw new Error("x"); };\n';
    const files = ["src/a.mts", "src/b.cts", "src/c.test.ts", "test/d.ts"];
    for (const f of files) writeFileSync(join(root, f), body);
    const report = await Effect.runPromise(
      Effect.gen(function* () {
        const loaded = yield* loadRules([rulesDir]);
        return yield* runRules(loaded.rules, files, { root });
      }).pipe(Effect.provide(layer)),
    );
    const flagged = [...new Set(report.violations.map((v) => v.file))].sort();
    expect(flagged).toEqual(["src/a.mts", "src/b.cts"]);
  });

  const flaggedBy = async (ruleId: string, files: Record<string, string>) => {
    const root = mkdtempSync(join(tmpdir(), "stack-ts-scope-"));
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(dirname(join(root, f)), { recursive: true });
      writeFileSync(join(root, f), body);
    }
    const report = await Effect.runPromise(
      Effect.gen(function* () {
        const loaded = yield* loadRules([rulesDir]);
        const rules = loaded.rules.filter((r) => r.pkg.id === ruleId);
        return yield* runRules(rules, Object.keys(files), { root });
      }).pipe(Effect.provide(layer)),
    );
    return [...new Set(report.violations.map((v) => v.file))].sort();
  };

  it("scope: no-null exempts only src/live/, and covers .tsx", async () => {
    const body = "export const n = null;\n";
    const flagged = await flaggedBy("no-null", {
      "src/live/x.ts": body,
      "src/x.ts": body,
      "src/feature/live/x.ts": body,
      "src/c.tsx": body,
    });
    expect(flagged).toEqual(["src/c.tsx", "src/feature/live/x.ts", "src/x.ts"]);
  });

  it("scope: no-enum flags declare enum in a .d.ts under src", async () => {
    const flagged = await flaggedBy("no-enum", { "src/x.d.ts": "declare enum E { A }\n" });
    expect(flagged).toEqual(["src/x.d.ts"]);
  });

  const liveScope: ReadonlyArray<readonly [string, string]> = [
    ["no-ambient-io", "export const t = Date.now();\n"],
    ["no-node-builtins", 'import { join } from "node:path";\nexport const j = join;\n'],
    ["schema-at-boundary", "export const p = (s: string) => JSON.parse(s);\n"],
    ["no-live-barrel", 'export * from "./live/x";\n'],
  ];
  for (const [id, body] of liveScope) {
    it(`scope: ${id} exempts src/live/ and test files, and covers .tsx/.mts/.cts`, async () => {
      const flagged = await flaggedBy(id, {
        "src/live/x.ts": body,
        "src/x.ts": body,
        "src/c.tsx": body,
        "src/d.mts": body,
        "src/e.cts": body,
        "src/x.test.ts": body,
      });
      expect(flagged).toEqual(["src/c.tsx", "src/d.mts", "src/e.cts", "src/x.ts"]);
    });
  }

  const countsIn = async (ruleId: string, bad: ReadonlyArray<string>) => {
    const loaded = await Effect.runPromise(loadAll);
    const rule = loaded.rules.find((r) => r.pkg.id === ruleId);
    if (rule === undefined) throw new Error(`${ruleId} is not loaded`);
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
      ]),
    ).toEqual([3, 1, 1, 1, 1, 1, 1]);
  });

  it("ui-kit-only flags every intrinsic tag, and parses JSX in .tsx", async () => {
    expect(
      await countsIn("ui-kit-only", [
        "div.tsx",
        "button.tsx",
        "svg.tsx",
        "nested.tsx",
        "namespaced.tsx",
        "custom-element.tsx",
      ]),
    ).toEqual([1, 1, 2, 1, 1, 1]);
  });

  it("machine-for-lifecycle flags each lifecycle union in a bad fixture", async () => {
    expect(
      await countsIn("machine-for-lifecycle", [
        "alias.ts",
        "alias-suffix.ts",
        "property.ts",
        "class-field.ts",
        "component.tsx",
      ]),
    ).toEqual([1, 2, 6, 1, 2]);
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

  it("scope: no-let-outside-stores allows let in *.store.ts and *.store.tsx only", async () => {
    const body = "export let n = 0;\n";
    const flagged = await flaggedBy("no-let-outside-stores", {
      "src/a.store.ts": body,
      "src/b.store.tsx": body,
      "src/c.ts": body,
      "src/f.mts": body,
      "src/g.cts": body,
      "src/live/d.ts": body,
      "src/store.ts": body,
      "src/e.store.test.ts": body,
    });
    expect(flagged).toEqual([
      "src/c.ts",
      "src/f.mts",
      "src/g.cts",
      "src/live/d.ts",
      "src/store.ts",
    ]);
  });

  it("scope: no-suppressions and no-focused-tests fire in test files, the size rules do not", async () => {
    const long = Array.from(
      { length: 301 },
      (_, i) => `export const a${String(i)} = ${String(i)};`,
    );
    const files = {
      "src/a.test.ts": `// @ts-ignore\nit.only("a", () => {});\n${long.join("\n")}\n`,
      "test/b.ts": `// @ts-ignore\nit.only("a", () => {});\n${long.join("\n")}\n`,
    };
    const suppress = ["src/a.test.ts", "test/b.ts"];
    expect(await flaggedBy("no-suppressions", files)).toEqual(suppress);
    expect(await flaggedBy("no-focused-tests", files)).toEqual(suppress);
    expect(await flaggedBy("size-limits-file", files)).toEqual([]);
    expect(await flaggedBy("size-limits-file", { "src/c.ts": `${long.join("\n")}\n` })).toEqual([
      "src/c.ts",
    ]);
  });

  describe("markdown-cap", () => {
    const Config = Schema.Record(Schema.String, Schema.Unknown);
    const Limits = Schema.Struct({ max: Schema.Number, capped: Schema.Array(Schema.String) });
    const configOf = (text: Option.Option<string>) =>
      Schema.decodeUnknownSync(Config)(JSON.parse(Option.getOrElse(text, () => "{}")));

    const load = async () => {
      const loaded = await Effect.runPromise(loadAll);
      const rule = loaded.rules.find((r) => r.pkg.id === "markdown-cap");
      if (rule === undefined) throw new Error("markdown-cap is not loaded");
      return rule;
    };

    const Constitution = Schema.Struct({
      markdown: Schema.Struct({
        agentWritableGlobs: Schema.Array(Schema.String),
        maxBytesPerFile: Schema.Number,
      }),
    });
    const constitution = () =>
      Schema.decodeUnknownSync(Constitution)(
        parse(
          readFileSync(
            fileURLToPath(new URL("../../../.trellis/constitution.yaml", import.meta.url)),
            "utf8",
          ),
        ),
      ).markdown;

    it("its config equals the constitution's markdown block", async () => {
      const rule = await load();
      const config = Schema.decodeUnknownSync(Limits)(configOf(rule.configText));
      expect(config.max).toBe(constitution().maxBytesPerFile);
      expect(config.capped).toEqual(constitution().agentWritableGlobs);
    });

    const flagged = async (max: number, files: Record<string, string>) => {
      const rule = await load();
      const config = configOf(rule.configText);
      const root = mkdtempSync(join(tmpdir(), "stack-ts-markdown-"));
      for (const [f, body] of Object.entries(files)) {
        mkdirSync(dirname(join(root, f)), { recursive: true });
        writeFileSync(join(root, f), body);
      }
      const changed = { ...rule, configText: Option.some(JSON.stringify({ ...config, max })) };
      const report = await Effect.runPromise(
        runRules([changed], Object.keys(files), { root }).pipe(Effect.provide(layer)),
      );
      return report.violations.map((v) => v.file).sort();
    };

    it("reports nothing on every tracked markdown file of this repo", async () => {
      const repo = fileURLToPath(new URL("../../..", import.meta.url));
      const tracked = execFileSync("git", ["ls-files", "-z", "--", "*.md", "*.markdown"], {
        cwd: repo,
        encoding: "utf8",
      })
        .split("\0")
        // Repo-specific: third-party vendored markdown is not ours to cap. The shipped rule must
        // not exclude vendor/ (user projects' vendor/ dirs have to stay checked); M2-08 excludes
        // this path for the repo's own run through repo-level config.
        .filter((f) => f !== "" && !f.startsWith("packages/stack-ts/vendor/"));
      expect(tracked.length).toBeGreaterThan(10);
      const rule = await load();
      const report = await Effect.runPromise(
        runRules(
          [rule],
          tracked.map((f) => join(repo, f)),
          { root: repo },
        ).pipe(Effect.provide(layer)),
      );
      expect(report.violations).toEqual([]);
    });

    it("changing the cap changes the result", async () => {
      const files = { "docs/plans/p.md": "x".repeat(5000) };
      expect(await flagged(12000, files)).toEqual([]);
      expect(await flagged(4000, files)).toEqual(["docs/plans/p.md"]);
    });

    it("scope: .markdown is checked; node_modules, dist and fixtures are not", async () => {
      const body = "x";
      expect(
        await flagged(12000, {
          "a/stray.markdown": body,
          "node_modules/p/a.md": body,
          "dist/a.md": body,
          "pkg/fixtures/a.md": body,
          "README.md": body,
        }),
      ).toEqual(["a/stray.markdown"]);
    });
  });

  for (const id of ids) {
    it(`RULES-06 renders the violation messages for ${id}`, async () => {
      const loaded = await Effect.runPromise(loadAll);
      const rule = loaded.rules.find((r) => r.pkg.id === id);
      expect(rule).toBeDefined();
      if (rule === undefined) return;
      // The bad fixtures are copied under <root>/src so the rule's own scope applies, as in a project.
      const root = mkdtempSync(join(tmpdir(), "stack-ts-messages-"));
      const files = rule.fixtures.bad.map((f, i) => {
        // markdown-cap judges the path inside the project, so its fixtures keep their layout.
        const dest =
          id === "markdown-cap"
            ? f.slice("fixtures/bad/".length)
            : join("src", `f${String(i)}`, basename(f));
        mkdirSync(dirname(join(root, dest)), { recursive: true });
        copyFileSync(join(rule.dir, f), join(root, dest));
        return dest;
      });
      const report = await Effect.runPromise(
        runRules([rule], files, { root }).pipe(Effect.provide(layer)),
      );
      const messages = [...new Set(report.violations.map((v) => v.message))].sort();
      expect(messages.length).toBeGreaterThan(0);
      expect(messages).toMatchSnapshot();
    });
  }

  for (const id of ids) {
    it(`testRule passes for ${id}`, async () => {
      const loaded = await Effect.runPromise(loadAll);
      const rule = loaded.rules.find((r) => r.pkg.id === id);
      expect(rule).toBeDefined();
      if (rule === undefined) return;
      const result = await Effect.runPromise(testRule(rule).pipe(Effect.provide(layer)));
      expect(result.failures).toEqual([]);
      expect(result.passed).toBe(true);
    });
  }
});
