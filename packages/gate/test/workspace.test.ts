import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { expansionOf, parseWorkspaceYaml, workspacePackages } from "../src/stages/workspace.js";
import { memoryFileSystem } from "./stage-helpers.js";

const scripts = '{"scripts":{"test":"vitest run"}}';

const packagesOf = (
  files: Readonly<Record<string, string>>,
  denyPaths: ReadonlyArray<string> = [],
) =>
  Effect.runPromise(
    workspacePackages("/r").pipe(Effect.provide(memoryFileSystem(files, denyPaths))),
  );

describe("workspace patterns", () => {
  it("reads the block list, with quotes and comments", () => {
    expect(
      parseWorkspaceYaml(
        "catalog:\n  a: 1\npackages:\n  - packages/*  # c\n  - 'apps/web'\n  - \"!x/y\"\n\nother: 1\n  - nope\n",
      ),
    ).toEqual({ patterns: ["packages/*", "apps/web", "!x/y"], errors: [] });
  });

  it("reports an inline list and an unreadable line", () => {
    expect(parseWorkspaceYaml("packages: [a, b]\n").errors).toHaveLength(1);
    expect(parseWorkspaceYaml("packages:\n  - a\n  - {x: 1}\n").errors).toHaveLength(1);
  });

  it("knows exactly three include forms", () => {
    expect(expansionOf("a/b")).toEqual({ kind: "exact", base: "a/b" });
    expect(expansionOf("./a/*")).toEqual({ kind: "children", base: "a" });
    expect(expansionOf("a/**")).toEqual({ kind: "tree", base: "a" });
    expect(expansionOf("a/*/b")).toBeUndefined();
    expect(expansionOf("**")).toBeUndefined();
    expect(expansionOf("*")).toBeUndefined();
  });
});

describe("workspacePackages", () => {
  it("expands exact, dir/*, dir/** and !negation, skipping node_modules", async () => {
    const found = await packagesOf({
      "/r/pnpm-workspace.yaml": "packages:\n  - apps/web\n  - libs/**\n  - pkgs/*\n  - '!pkgs/b'\n",
      "/r/apps/web/package.json": scripts,
      "/r/apps/other/package.json": scripts,
      "/r/libs/package.json": scripts,
      "/r/libs/x/y/package.json": scripts,
      "/r/libs/x/node_modules/z/package.json": scripts,
      "/r/pkgs/a/package.json": scripts,
      "/r/pkgs/b/package.json": scripts,
      "/r/pkgs/not-a-package/readme": "x",
    });

    expect(found.problems).toEqual([]);
    expect(found.packages.map((one) => one.dir)).toEqual([
      "apps/web",
      "libs",
      "libs/x/y",
      "pkgs/a",
    ]);
  });

  it("is one root package without a workspace file", async () => {
    const found = await packagesOf({ "/r/package.json": scripts });

    expect(found.packages.map((one) => one.dir)).toEqual(["."]);
  });

  it("reports an unsupported pattern instead of dropping it", async () => {
    const found = await packagesOf({
      "/r/pnpm-workspace.yaml": "packages:\n  - a/*/b\n  - pkgs/*\n",
      "/r/pkgs/a/package.json": scripts,
    });

    expect(found.packages.map((one) => one.dir)).toEqual(["pkgs/a"]);
    expect(found.problems.map((p) => [p.file, p.rule])).toEqual([
      ["pnpm-workspace.yaml", "workspace-error"],
    ]);
  });

  it("reports an unreadable directory, package.json and workspace file", async () => {
    const files = {
      "/r/pnpm-workspace.yaml": "packages:\n  - pkgs/*\n  - libs/*\n",
      "/r/pkgs/a/package.json": scripts,
      "/r/pkgs/b/package.json": scripts,
      "/r/libs/c/package.json": scripts,
    };

    const dir = await packagesOf(files, ["/r/libs"]);
    const pkg = await packagesOf(files, ["/r/pkgs/b/package.json"]);
    const yaml = await packagesOf(files, ["/r/pnpm-workspace.yaml"]);

    expect(dir.problems.map((p) => p.file)).toEqual(["libs"]);
    expect(pkg.problems.map((p) => p.file)).toEqual(["pkgs/b/package.json"]);
    expect(pkg.packages.map((one) => one.dir)).toEqual(["libs/c", "pkgs/a"]);
    expect(yaml.problems.map((p) => p.file)).toEqual(["pnpm-workspace.yaml"]);
    expect([dir, pkg, yaml].flatMap((one) => one.problems.map((p) => p.rule))).toEqual([
      "workspace-error",
      "workspace-error",
      "workspace-error",
    ]);
  });

  it("reports an unparseable package.json and invalid scripts", async () => {
    const found = await packagesOf({
      "/r/pnpm-workspace.yaml": "packages:\n  - pkgs/*\n",
      "/r/pkgs/a/package.json": "{nope",
      "/r/pkgs/b/package.json": '{"scripts":{"test":1}}',
      "/r/pkgs/c/package.json": '{"scripts":"x"}',
    });

    expect(found.packages).toEqual([]);
    expect(found.problems.map((p) => p.file)).toEqual([
      "pkgs/a/package.json",
      "pkgs/b/package.json",
      "pkgs/c/package.json",
    ]);
  });
});
