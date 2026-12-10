import { readFileSync } from "node:fs";
import { Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vitest";
import { scriptedToolRunner, stackRulesStage, staticStage, type Stage } from "../src/index.js";
import { runStage } from "../src/run-stage.js";
import { failing } from "./helpers.js";
import { fixtureRoot } from "./live-helpers.js";
import { memoryFileSystem } from "./stage-helpers.js";

/** The input digests a stage reports, read from the failure of a stage that runs nothing and fails. */
const inputsOf = async (stage: Stage, files: Readonly<Record<string, string>>) => {
  const fake = scriptedToolRunner(() => ({ exitCode: 0, stdout: "", stderr: "" }));
  const layer = Layer.mergeAll(memoryFileSystem(files), fake.layer);
  const outcome = await Effect.runPromise(
    runStage({ ...stage, run: () => Effect.succeed(failing("x")) }, 0).pipe(Effect.provide(layer)),
  );

  return Option.getOrUndefined(outcome.failure)?.repro.inputs;
};

const config = readFileSync(
  `${fixtureRoot("stack-rules/pass")}/.trellis/trellis.yaml`,
  "utf8",
).replace("dirs: [rules]", "dirs: [rules, more]");

const stackFiles = {
  "/p/.trellis/trellis.yaml": config,
  "/p/.trellis/constitution.yaml": "version: 1",
  "/p/pnpm-lock.yaml": "lock",
  "/p/package.json": "{}",
  "/p/rules/a/rule.yaml": "id: a",
  "/p/rules/a/check.sh": "echo",
  "/p/more/b/rule.yaml": "id: b",
  "/plugin/package.json": "{}",
  "/plugin/src/index.ts": "export {}",
  "/plugin/src/deep/rule.ts": "export {}",
};

const stack = stackRulesStage({
  root: "/p",
  plugins: [{ name: "x", entry: "/plugin/src/index.ts" }],
});

describe("stack-rules inputs", () => {
  it.each([
    ["a rule file", "/p/rules/a/rule.yaml", "id: changed"],
    ["a file beside a rule", "/p/rules/a/check.sh", "echo changed"],
    ["a file in a second rules dir", "/p/more/b/rule.yaml", "id: changed"],
    ["a new rule file", "/p/rules/c/rule.yaml", "id: c"],
    ["the constitution", "/p/.trellis/constitution.yaml", "version: 2"],
    ["the config", "/p/.trellis/trellis.yaml", `${config}\n# x`],
    ["a plugin source", "/plugin/src/deep/rule.ts", "export const x = 1"],
  ])("change with %s", async (_name, path, text) => {
    const base = await inputsOf(stack, stackFiles);

    expect(await inputsOf(stack, stackFiles)).toEqual(base);
    expect(await inputsOf(stack, { ...stackFiles, [path]: text })).not.toEqual(base);
  });
});

const staticFiles = {
  "/s/pnpm-lock.yaml": "lock",
  "/s/package.json": "{}",
  "/s/tsconfig.base.json": "{}",
  "/s/eslint.config.js": "a",
  "/s/.dependency-cruiser.cjs": "b",
  "/s/packages/a/tsconfig.json": "{}",
  "/s/packages/a/test/tsconfig.json": "{}",
  "/s/packages/a/eslint.config.js": "c",
  "/s/packages/a/package.json": "{}",
};

const staticAll = staticStage({
  root: "/s",
  tsconfigs: ["packages/a/tsconfig.json", "packages/a/test/tsconfig.json"],
  lintProjects: [{ dir: "packages/a", paths: ["src"] }],
});

describe("static inputs", () => {
  it.each(Object.keys(staticFiles))("change with %s", async (path) => {
    const base = await inputsOf(staticAll, staticFiles);

    expect(await inputsOf(staticAll, { ...staticFiles, [path]: "changed" })).not.toEqual(base);
  });
});
