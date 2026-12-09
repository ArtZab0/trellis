import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashLocation } from "@trellis/rules";
import { stackTsOxlintPlugins } from "@trellis/stack-ts/live/plugins";
import { Effect, FileSystem, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { commands, type Output, runCli } from "../src/index.js";
import { nodeFileSystem } from "../src/live/fs.js";

const here = dirname(fileURLToPath(import.meta.url));
const stackRules = join(here, "../../stack-ts/rules");
const configYaml = readFileSync(join(here, "../../core/test/fixtures/valid/trellis.yaml"), "utf8");

const parseJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const RULE = "no-new-date";
const LINE = "export const a = new Date();";

const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const put = (root: string, file: string, text: string): void => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};

const addDateRule = (root: string, baseline?: string): void => {
  const rule = `rules/${RULE}`;
  put(
    root,
    `${rule}/rule.yaml`,
    [
      "version: 1",
      `id: ${RULE}`,
      "kind: api-ban",
      "engine: ast-grep",
      'scope: { include: ["src/**/*.ts"] }',
      "tier: 1",
      "message: message.md",
      "config: config.yaml",
      ...(baseline === undefined ? [] : ["baseline: baseline.json"]),
      "fixtures: { bad: fixtures/bad, good: fixtures/good }",
      "",
    ].join("\n"),
  );
  put(root, `${rule}/message.md`, "Do not call `new Date()`.\n\nFix: read the `Clock` service.\n");
  put(root, `${rule}/config.yaml`, "language: TypeScript\nrule:\n  pattern: new Date($$$ARGS)\n");
  put(root, `${rule}/fixtures/bad/a.ts`, "export const now = new Date();\n");
  put(root, `${rule}/fixtures/good/a.ts`, "export const n = 1;\n");

  if (baseline !== undefined) put(root, `${rule}/baseline.json`, baseline);
};

/** A temp project: config, both locked rules, the `no-new-date` rule and a clean `src/a.ts`. */
const project = (config: string = "rules:\n  exclude: [rules/**]\n"): string => {
  const root = mkdtempSync(join(tmpdir(), "trellis-check-"));
  dirs.push(root);
  put(root, ".trellis/trellis.yaml", `${configYaml}${config}`);

  for (const id of ["no-suppressions", "no-focused-tests"]) {
    cpSync(join(stackRules, id), join(root, "rules", id), { recursive: true });
  }

  addDateRule(root);
  put(root, "src/a.ts", "export const a = 1;\n");

  return root;
};

const check = (root: string, extra: ReadonlyArray<string> = []): Promise<Output> =>
  Effect.runPromise(
    runCli(commands, ["check", ...extra], { cwd: root, plugins: stackTsOxlintPlugins }).pipe(
      Effect.provideService(FileSystem.FileSystem, nodeFileSystem),
    ),
  );

describe("trellis check", () => {
  it("is green on a clean project and prints the excludes", async () => {
    const out = await check(project());
    expect(out.exitCode).toBe(0);
    expect(out.stderr).toBe("");
    expect(out.stdout).toMatch(/^No violations; 0 baselined; 3 rule\(s\) over \d+ file\(s\)\.\n/);
    expect(out.stdout).toContain("Excluded: rules/**\n");
  });

  it("prints sorted file:line:col rule message lines and exits 1", async () => {
    const root = project();
    put(root, "src/b.ts", `export const x = 1;\n${LINE}\n`);
    put(root, "src/a.ts", `${LINE}\n\n  export const d = new Date(1);\n`);
    const out = await check(root);
    expect(out.exitCode).toBe(1);
    const lines = out.stdout.split("\n");
    expect(lines.slice(0, 3).map((l) => l.split(" ")[0])).toEqual([
      "src/a.ts:1:18",
      "src/a.ts:3:20",
      "src/b.ts:2:18",
    ]);
    expect(lines[0]).toMatch(/^src\/a\.ts:1:18 no-new-date \S/);
    expect(lines[3]).toBe("3 violation(s) in 2 file(s); 0 baselined; 3 rule(s) over 3 file(s).");
    expect(lines[4]).toBe("Excluded: rules/**");
  });

  it("orders non-ASCII paths by code unit and is stable across runs", async () => {
    const root = project();

    for (const name of ["é", "z", "ä", "Z"]) put(root, `src/${name}.ts`, `${LINE}\n`);
    const out = await check(root);
    const files = out.stdout.split("\n").flatMap((l) => l.match(/^(src\/\S+?\.ts):/)?.[1] ?? []);
    expect(files).toEqual(["src/Z.ts", "src/z.ts", "src/ä.ts", "src/é.ts"]);
    expect(await check(root)).toEqual(out);
  });

  it("--json prints the canonical report wrapper", async () => {
    const root = project();
    put(root, "src/b.ts", `${LINE}\n`);
    const human = await check(root);
    const message = (human.stdout.split("\n")[0] ?? "").replace("src/b.ts:1:18 no-new-date ", "");
    const out = await check(root, ["--json"]);
    expect(out.exitCode).toBe(1);
    const ids = ["no-focused-tests", "no-new-date", "no-suppressions"];

    const expected = {
      ok: false,
      report: {
        rules: ids,
        covered: ids.map((rule) => ({ rule, files: ["src/a.ts", "src/b.ts"] })),
        violations: [{ rule: RULE, file: "src/b.ts", line: 1, col: 18, message }],
      },
      missingLockedRules: [],
      baselined: 0,
      files: 3,
      exclude: ["rules/**"],
      warnings: [],
    };

    expect(out.stdout).toBe(`${JSON.stringify(expected)}\n`);
    expect(await check(root, ["--json"])).toEqual(out);
  });

  it("applies rules.exclude to every rule, locked ones included", async () => {
    const root = project("rules:\n  exclude: [rules/**, src/gen/**, '**/*.fix.ts']\n");
    put(root, "src/gen/x.ts", `${LINE}\n// eslint-disable-next-line\n`);
    put(root, "src/.hidden/y.fix.ts", `${LINE}\n`);
    put(root, "src/a.fix.ts", `${LINE}\n`);
    const out = await check(root);
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain("Excluded: rules/**, src/gen/**, **/*.fix.ts");
    put(root, "src/real.ts", "// eslint-disable-next-line\nexport const r = 1;\n");
    const failed = await check(root);
    expect(failed.exitCode).toBe(1);
    expect(failed.stdout).toContain("src/real.ts:1:1 no-suppressions");
  });

  it("honours rules.dirs", async () => {
    const root = project("rules:\n  dirs: [custom]\n  exclude: [custom/**, rules/**]\n");
    cpSync(join(root, "rules"), join(root, "custom"), { recursive: true });
    rmSync(join(root, "rules/no-suppressions"), { recursive: true });
    rmSync(join(root, "rules/no-focused-tests"), { recursive: true });
    put(root, "src/b.ts", `${LINE}\n`);
    const out = await check(root);
    expect(out.exitCode).toBe(1);
    expect(out.stdout).toContain("src/b.ts:1:18 no-new-date");
  });

  it("fails and names a locked rule that is not loaded", async () => {
    const root = project();
    rmSync(join(root, "rules/no-focused-tests"), { recursive: true });
    const out = await check(root);
    expect(out.exitCode).toBe(1);
    expect(out.stdout).toContain("missing locked rule: no-focused-tests");
    const json = parseJson((await check(root, ["--json"])).stdout);
    expect(json).toMatchObject({ missingLockedRules: ["no-focused-tests"], ok: false });
  });

  it("exits 2 when .trellis/trellis.yaml is missing", async () => {
    const root = project();
    rmSync(join(root, ".trellis"), { recursive: true });
    const out = await check(root);
    expect(out.exitCode).toBe(2);
    expect(out.stderr).toContain("trellis.yaml");
    const json = await check(root, ["--json"]);
    expect(json.exitCode).toBe(2);
    expect(parseJson(json.stdout)).toMatchObject({ error: "ConfigError" });
  });

  it("exits 2 on a broken rule package", async () => {
    const root = project();
    put(root, "rules/no-new-date/config.yaml", "not: [valid\n");
    expect((await check(root)).exitCode).toBe(2);
  });

  it("does not count a violation covered by a baseline", async () => {
    const root = project();

    const baseline = `${JSON.stringify({
      version: 1,
      rule: RULE,
      count: 1,
      locations: [
        {
          file: "src/b.ts",
          hash: hashLocation({ rule: RULE, file: "src/b.ts", lineText: LINE, occurrence: 0 }),
        },
      ],
    })}\n`;

    addDateRule(root, baseline);
    put(root, "src/b.ts", `${LINE}\n`);
    const out = await check(root);
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain("No violations; 1 baselined;");
    put(root, "src/c.ts", `${LINE}\n`);
    const grown = await check(root);
    expect(grown.exitCode).toBe(1);
    expect(grown.stdout).toContain("src/c.ts:1:18 no-new-date");
    expect(grown.stdout).not.toContain("src/b.ts");
  });

  it("fails with exit 2 when rules.exclude removes every file", async () => {
    const root = project("rules:\n  exclude: ['**']\n");
    const out = await check(root);
    expect(out.exitCode).toBe(2);
    expect(out.stderr).toMatch(/^no files to check \(rules\.exclude removed all \d+ files\)\n$/);
  });

  it("warns, without failing, about an exclude pattern that matched no file", async () => {
    const root = project("rules:\n  exclude: [rules/**, src/gen, ./nothing/**]\n");
    put(root, "src/gen/x.ts", `${LINE}\n`);
    const out = await check(root);
    expect(out.exitCode).toBe(1);
    expect(out.stdout).toContain('warning: exclude pattern "src/gen" matched no file\n');
    expect(out.stdout).toContain('warning: exclude pattern "./nothing/**" matched no file\n');
    expect(out.stdout).toContain("src/gen/x.ts:1:18 no-new-date");
    expect(out.stdout).not.toContain('"rules/**" matched');
    const json = parseJson((await check(root, ["--json"])).stdout);
    expect(json).toMatchObject({
      warnings: [
        'warning: exclude pattern "src/gen" matched no file',
        'warning: exclude pattern "./nothing/**" matched no file',
      ],
    });
  });

  it("strips a leading ./ from exclude patterns", async () => {
    const root = project("rules:\n  exclude: [rules/**, ./src/gen/**]\n");
    put(root, "src/gen/x.ts", `${LINE}\n`);
    const out = await check(root);
    expect(out.exitCode).toBe(0);
    expect(out.stdout).not.toContain("warning");
  });

  it("exits 2 naming a rules.dirs entry that is missing or not a directory", async () => {
    const missing = await check(project("rules:\n  dirs: [rules, nope]\n  exclude: [rules/**]\n"));
    expect(missing.exitCode).toBe(2);
    expect(missing.stderr).toContain('"nope"');
    const root = project("rules:\n  dirs: [src/a.ts]\n  exclude: [rules/**]\n");
    const file = await check(root);
    expect(file.exitCode).toBe(2);
    expect(file.stderr).toContain('"src/a.ts"');
  });

  it("runs an oxlint stack rule through the vendored plugins", async () => {
    const root = project();
    cpSync(join(stackRules, "no-array-filter-map"), join(root, "rules/no-array-filter-map"), {
      recursive: true,
    });
    put(
      root,
      "src/f.ts",
      "const xs = [1];\nexport const e = xs.filter((x) => x > 0).map((x) => x);\n",
    );
    const out = await check(root);
    expect(out.exitCode).toBe(1);
    expect(out.stdout).toMatch(/^src\/f\.ts:2:\d+ no-array-filter-map \S/);
  });

  it("fails loudly (exit 2) when an oxlint rule has no plugins registered", async () => {
    const root = project();
    cpSync(join(stackRules, "no-array-filter-map"), join(root, "rules/no-array-filter-map"), {
      recursive: true,
    });
    const out = await Effect.runPromise(
      runCli(commands, ["check"], { cwd: root }).pipe(
        Effect.provideService(FileSystem.FileSystem, nodeFileSystem),
      ),
    );
    expect(out.exitCode).toBe(2);
    expect(out.stderr).toContain("not registered");
  });

  it("rejects unknown flags", async () => {
    expect((await check(project(), ["--nope"])).exitCode).toBe(2);
  });

  // RULES-07: the repo's own config and stack rules fail on a planted suppression.
  it("fails on a planted suppression under the repo's real config", async () => {
    const root = mkdtempSync(join(tmpdir(), "trellis-check-"));
    dirs.push(root);
    cpSync(join(here, "../../../.trellis/trellis.yaml"), join(root, ".trellis/trellis.yaml"));
    cpSync(stackRules, join(root, "packages/stack-ts/rules"), { recursive: true });
    put(root, "packages/demo/src/a.ts", "export const a = 1;\n");
    const clean = await check(root);
    expect(clean.stdout).toMatch(/No violations; 0 baselined; \d+ rule\(s\)/);
    expect(clean.exitCode).toBe(0);
    put(
      root,
      "packages/demo/src/a.ts",
      "// eslint-disable-next-line no-console\nexport const a = 1;\n",
    );
    const planted = await check(root);
    expect(planted.exitCode).toBe(1);
    expect(planted.stdout).toMatch(/^packages\/demo\/src\/a\.ts:1:\d+ no-suppressions \S/);
  }, 60_000);
});
