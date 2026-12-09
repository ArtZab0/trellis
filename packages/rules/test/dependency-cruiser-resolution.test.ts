import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Layer, Path, PlatformError } from "effect";
import { describe, expect, it } from "vitest";
import { Engines, loadRulePackage, runRules } from "../src/index.js";
import { dependencyCruiserEngine } from "../src/live/dependency-cruiser.js";

const fail = (method: string, path: string) =>
  PlatformError.systemError({
    _tag: "NotFound",
    module: "FileSystem",
    method,
    description: "failed",
    pathOrDescriptor: path,
  });

const diskFs = FileSystem.makeNoop({
  exists: (path) =>
    Effect.try({
      try: () => statSync(path).isFile() || statSync(path).isDirectory(),
      catch: () => fail("exists", path),
    }).pipe(Effect.orElseSucceed(() => false)),
  readFileString: (path) =>
    Effect.try({ try: () => readFileSync(path, "utf8"), catch: () => fail("read", path) }),
  stat: (path) =>
    Effect.try({
      try: () =>
        ({
          type: statSync(path).isFile() ? "File" : "Directory",
        }) as unknown as FileSystem.File.Info,
      catch: () => fail("stat", path),
    }),
  readDirectory: (path, options) =>
    Effect.try({
      try: () => readdirSync(path, { recursive: options?.recursive ?? false, encoding: "utf8" }),
      catch: () => fail("readDirectory", path),
    }),
});

const engine = Effect.runSync(
  dependencyCruiserEngine.pipe(Effect.provideService(FileSystem.FileSystem, diskFs)),
);

const layer = Layer.mergeAll(
  Layer.succeed(FileSystem.FileSystem, diskFs),
  Layer.succeed(Engines, new Map([[engine.id, engine]])),
  Path.layer,
);

const ruleDir = join(
  fileURLToPath(new URL(".", import.meta.url)),
  "../../stack-ts/rules/no-unresolvable-import",
);

const write = (root: string, files: Record<string, string>): void => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
};

const run = (root: string, files: ReadonlyArray<string>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const rule = yield* loadRulePackage(ruleDir);
      const report = yield* runRules([rule], files, { root });

      return report.violations.map((v) => v.message);
    }).pipe(Effect.provide(layer)),
  );

describe("dependency-cruiser resolution (no-unresolvable-import)", () => {
  it("does not flag exports-only, .d.ts-only, @types and tsconfig-alias imports", async () => {
    const root = mkdtempSync(join(tmpdir(), "trellis-resolve-"));
    write(root, {
      "node_modules/esm-only/package.json": JSON.stringify({
        name: "esm-only",
        type: "module",
        exports: { ".": { import: "./esm.js" } },
      }),
      "node_modules/esm-only/esm.js": "export const x = 1;\n",
      "node_modules/typed-only/package.json": JSON.stringify({
        name: "typed-only",
        exports: { ".": { types: "./index.d.ts" } },
      }),
      "node_modules/typed-only/index.d.ts": "export declare const y: number;\n",
      "node_modules/@types/plain/package.json": JSON.stringify({
        name: "@types/plain",
        types: "index.d.ts",
      }),
      "node_modules/@types/plain/index.d.ts": "export declare const z: number;\n",
      "tsconfig.json": JSON.stringify({
        compilerOptions: { baseUrl: ".", paths: { "@app/*": ["src/lib/*"] } },
      }),
      "src/lib/util.ts": "export const u = 1;\n",
      "src/types.d.ts": "export type T = number;\n",
      "src/a.ts": [
        'import { x } from "esm-only";',
        'import { y } from "typed-only";',
        'import { z } from "plain";',
        'import { u } from "@app/util";',
        'import type { T } from "./types.js";',
        "export const all = [x, y, z, u];",
        "export type Alias = T;",
        "",
      ].join("\n"),
    });
    expect(await run(root, ["src/a.ts"])).toEqual([]);
  });

  it("still flags a missing module", async () => {
    const root = mkdtempSync(join(tmpdir(), "trellis-resolve-"));
    write(root, { "src/a.ts": 'import { q } from "nope-nothing";\nexport const r = q;\n' });
    expect(await run(root, ["src/a.ts"])).toHaveLength(1);
  });

  it("reports nothing on real repo files importing effect and @trellis/*", async () => {
    const repo = join(fileURLToPath(new URL(".", import.meta.url)), "../../..");

    const files = [
      "packages/rules/src/index.ts",
      "packages/rules/src/run-rules.ts",
      "packages/core/src/index.ts",
      "packages/stack-ts/src/live/plugins.ts",
      "packages/stack-ts/test/rules.test.ts",
    ];

    expect(await run(repo, files)).toEqual([]);
  });
});
