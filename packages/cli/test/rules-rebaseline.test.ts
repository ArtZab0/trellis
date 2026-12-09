import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashLocation } from "@trellis/rules";
import { stackTsOxlintPlugins } from "@trellis/stack-ts/live/plugins";
import { Effect, FileSystem } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { commands, type Output, runCli } from "../src/index.js";
import { nodeFileSystem } from "../src/live/fs.js";

const stackRules = join(dirname(fileURLToPath(import.meta.url)), "../../stack-ts/rules");

const RULE = "no-new-date";

const LINES = [
  "export const a = new Date();",
  "export const b = new Date(1);",
  "export const c = new Date(2);",
];

const baselineFor = (
  lines: ReadonlyArray<string>,
  extra: ReadonlyArray<{ file: string; hash: string }> = [],
): string =>
  `${JSON.stringify(
    {
      version: 1,
      rule: RULE,
      count: lines.length + extra.length,
      locations: [
        ...lines.map((lineText) => ({
          file: "src/a.ts",
          hash: hashLocation({ rule: RULE, file: "src/a.ts", lineText, occurrence: 0 }),
        })),
        ...extra,
      ],
    },
    null,
    2,
  )}\n`;

const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const put = (root: string, file: string, text: string): void => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};

/** Writes a rule package; `baseline` undefined means the manifest has no `baseline` field. */
const addRule = (root: string, id: string, include: string, baseline?: string): void => {
  const rule = `rules/${id}`;
  put(
    root,
    `${rule}/rule.yaml`,
    [
      "version: 1",
      `id: ${id}`,
      "kind: api-ban",
      "engine: ast-grep",
      `scope: { include: ["${include}"] }`,
      "tier: 1",
      "message: message.md",
      "config: config.yaml",
      ...(baseline === undefined ? [] : ["baseline: baseline.json"]),
      "fixtures: { bad: fixtures/bad, good: fixtures/good }",
      "",
    ].join("\n"),
  );
  put(
    root,
    `${rule}/message.md`,
    "Do not call `new Date()`.\n\nFix: read the time from the `Clock` service.\n",
  );
  put(root, `${rule}/config.yaml`, "language: TypeScript\nrule:\n  pattern: new Date($$$ARGS)\n");
  put(root, `${rule}/fixtures/bad/a.ts`, "export const now = new Date();\n");
  put(root, `${rule}/fixtures/good/a.ts`, "export const n = 1;\n");

  if (baseline !== undefined) put(root, `${rule}/baseline.json`, baseline);
};

/** A temp project with one ast-grep rule (`no-new-date`), its baseline and `src/a.ts`. */
const project = (): string => {
  const root = mkdtempSync(join(tmpdir(), "trellis-rebaseline-"));
  dirs.push(root);
  addRule(root, RULE, "src/**/*.ts", baselineFor(LINES));
  put(root, "src/a.ts", `${LINES.join("\n")}\n`);

  return root;
};

const rebaseline = (root: string, extra: ReadonlyArray<string> = []): Promise<Output> =>
  Effect.runPromise(
    runCli(commands, ["rules", "rebaseline", ...extra], {
      cwd: root,
      plugins: stackTsOxlintPlugins,
    }).pipe(Effect.provideService(FileSystem.FileSystem, nodeFileSystem)),
  );

const baselinePath = (root: string): string => join(root, "rules", RULE, "baseline.json");

describe("trellis rules rebaseline", () => {
  it("shrinks the baseline when a violation is fixed, then is a no-op", async () => {
    const root = project();
    put(root, "src/a.ts", `${[...LINES.slice(0, 2), "export const c = 2;"].join("\n")}\n`);
    const first = await rebaseline(root);
    expect(first).toEqual({ exitCode: 0, stdout: `${RULE}: 3 → 2\n`, stderr: "" });
    expect(readFileSync(baselinePath(root), "utf8")).toBe(baselineFor(LINES.slice(0, 2)));
    const second = await rebaseline(root);
    expect(second.exitCode).toBe(0);
    expect(second.stdout).toBe("Nothing to rebaseline: 1 baseline(s) already match the code.\n");
    expect(readFileSync(baselinePath(root), "utf8")).toBe(baselineFor(LINES.slice(0, 2)));
  });

  it("rebaselines an oxlint stack rule through the vendored plugins", async () => {
    const root = mkdtempSync(join(tmpdir(), "trellis-rebaseline-oxlint-"));
    dirs.push(root);
    const id = "no-array-filter-map";
    cpSync(join(stackRules, id), join(root, "rules", id), { recursive: true });
    const manifest = join(root, "rules", id, "rule.yaml");
    writeFileSync(manifest, `${readFileSync(manifest, "utf8")}baseline: baseline.json\n`);
    const lineText = "export const e = xs.filter((x) => x > 0).map((x) => x);";
    put(root, "src/f.ts", `const xs = [1];\n${lineText}\n`);

    const location = (file: string, text: string) => ({
      file,
      hash: hashLocation({ rule: id, file, lineText: text, occurrence: 0 }),
    });

    const locations = [location("src/f.ts", lineText), location("src/gone.ts", "gone")];
    put(
      root,
      `rules/${id}/baseline.json`,
      `${JSON.stringify({ version: 1, rule: id, count: 2, locations }, null, 2)}\n`,
    );
    const out = await rebaseline(root);
    expect(out).toEqual({ exitCode: 0, stdout: `${id}: 2 → 1\n`, stderr: "" });
  });

  it("is a no-op when nothing was fixed", async () => {
    const root = project();
    const before = readFileSync(baselinePath(root), "utf8");
    const out = await rebaseline(root);
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain("Nothing to rebaseline");
    expect(readFileSync(baselinePath(root), "utf8")).toBe(before);
  });

  it("refuses to grow a baseline, names the violation and writes nothing", async () => {
    const root = project();
    put(root, "src/a.ts", `${[...LINES, "export const d = new Date(3);"].join("\n")}\n`);
    const before = readFileSync(baselinePath(root), "utf8");
    const out = await rebaseline(root, ["--rules", "rules"]);
    expect(out.exitCode).toBe(1);
    expect(out.stdout).toContain("src/a.ts:4:18 no-new-date");
    expect(readFileSync(baselinePath(root), "utf8")).toBe(before);
    expect(await rebaseline(root, ["--rules", "rules"])).toEqual(out);
  });

  it("reports a broken rule package and exits 2", async () => {
    const root = project();
    put(root, `rules/${RULE}/baseline.json`, "{}\n");
    const out = await rebaseline(root);
    expect(out.exitCode).toBe(2);
    expect(out.stderr).not.toBe("");
  });

  it("drops the entries of a deleted file", async () => {
    const root = project();
    const gone = { file: "src/gone.ts", hash: "sha256:00" };
    put(root, `rules/${RULE}/baseline.json`, baselineFor(LINES, [gone]));
    const out = await rebaseline(root);
    expect(out.stdout).toBe(`${RULE}: 4 → 3\n`);
    expect(readFileSync(baselinePath(root), "utf8")).toBe(baselineFor(LINES));
    expect(existsSync(`${baselinePath(root)}.tmp`)).toBe(false);
  });

  it("does not follow symbolic links and ignores broken ones", async () => {
    const root = project();
    put(root, "elsewhere/x.ts", "export const x = new Date();\n");
    symlinkSync(join(root, "elsewhere"), join(root, "src/linked"));
    symlinkSync(join(root, "missing.ts"), join(root, "src/broken.ts"));
    const out = await rebaseline(root);
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain("Nothing to rebaseline");
  });

  it("skips tool directories at any depth", async () => {
    const root = project();

    for (const d of ["node_modules", "dist", ".git", ".turbo", ".claude", "coverage", ".vitest"]) {
      put(root, `src/deep/${d}/x.ts`, "export const x = new Date();\n");
    }

    const out = await rebaseline(root);
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain("Nothing to rebaseline");
  });

  it("takes --root, and resolves it against the cwd", async () => {
    const root = project();
    put(root, "src/a.ts", `${LINES.slice(0, 2).join("\n")}\n`);

    const out = await Effect.runPromise(
      runCli(commands, ["rules", "rebaseline", "--root", basename(root)], {
        cwd: dirname(root),
        plugins: stackTsOxlintPlugins,
      }).pipe(Effect.provideService(FileSystem.FileSystem, nodeFileSystem)),
    );

    expect(out.stdout).toBe(`${RULE}: 3 → 2\n`);
  });

  it("handles two baselines in a stable order and leaves a rule without one alone", async () => {
    const root = project();
    const other = ["export const z = new Date();", "export const y = new Date(1);"];

    const otherBaseline = (lines: ReadonlyArray<string>) =>
      baselineFor(lines).replaceAll(RULE, "a-other").replaceAll("src/a.ts", "src/b.ts");

    addRule(root, "a-other", "src/b.ts", otherBaseline([]));
    put(root, "src/b.ts", "export const z = 1;\nexport const y = 2;\n");
    addRule(root, "no-baseline", "src/none/**/*.ts");
    put(root, "src/a.ts", "export const a = 1;\n");
    const stale = baselineFor(other).replaceAll(RULE, "a-other").replaceAll("src/a.ts", "src/b.ts");
    put(root, "rules/a-other/baseline.json", stale);
    const first = await rebaseline(root);
    expect(first.stdout).toBe(`a-other: 2 → 0\n${RULE}: 3 → 0\n`);
    expect(existsSync(join(root, "rules/no-baseline/baseline.json"))).toBe(false);
  });

  it("rejects an empty --rules", async () => {
    const out = await rebaseline(project(), ["--rules", ""]);
    expect(out.exitCode).toBe(2);
    expect(out.stderr).toContain("--rules");
  });
});

describe("nodeFileSystem", () => {
  it("stat tells files from directories, readLink spots symbolic links", async () => {
    const root = project();
    symlinkSync(join(root, "src"), join(root, "link"));

    const run = <A, E>(e: Effect.Effect<A, E, FileSystem.FileSystem>) =>
      Effect.runPromise(e.pipe(Effect.provideService(FileSystem.FileSystem, nodeFileSystem)));

    const types = await run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;

        return [
          (yield* fs.stat(join(root, "src/a.ts"))).type,
          (yield* fs.stat(join(root, "src"))).type,
          yield* fs.readLink(join(root, "link")),
          yield* Effect.result(fs.readLink(join(root, "src/a.ts"))),
          yield* Effect.result(fs.stat(join(root, "nope"))),
        ] as const;
      }),
    );

    expect(types[0]).toBe("File");
    expect(types[1]).toBe("Directory");
    expect(types[2]).toBe(join(root, "src"));
    expect(types[3]._tag).toBe("Failure");
    expect(types[4]._tag).toBe("Failure");
  });
});
