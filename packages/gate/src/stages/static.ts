import { Effect } from "effect";
import type { Finding } from "@trellis/schema";
import type { Stage } from "../stage.js";
import { runTool, type ToolResult } from "../tool-runner.js";
import { finish, judge, type Parsed } from "./findings.js";
import { filesDigest } from "./input-digests.js";
import { parseDepcruise, parseEslint, parseTsc } from "./static-parse.js";

/** What the `static` stage checks, all paths relative to `root`. */
export interface StaticOptions {
  /** The project directory every tool runs in. */
  readonly root: string;
  /** TypeScript projects for `tsc --noEmit -p`. Default `["tsconfig.json"]`. */
  readonly tsconfigs?: ReadonlyArray<string>;
  /** Paths for eslint. Default `["."]`. */
  readonly lintPaths?: ReadonlyArray<string>;
  /**
   * Run eslint once per directory (relative to `root`) with its own paths, instead of once at
   * `root`. A monorepo needs this: typed linting over every package at once runs out of memory.
   */
  readonly lintProjects?: ReadonlyArray<{
    readonly dir: string;
    readonly paths: ReadonlyArray<string>;
  }>;
  /** dependency-cruiser config. Default `.dependency-cruiser.cjs`. */
  readonly depcruiseConfig?: string;
  /** Paths for dependency-cruiser. Default `["src"]`. */
  readonly depcruisePaths?: ReadonlyArray<string>;
  /**
   * Files whose combined digest is the stage's input. Default: the lockfile, `package.json` and
   * `tsconfig.base.json`, every tsconfig the stage runs, each lint project's `package.json` and
   * eslint config, the root eslint config and the dependency-cruiser config.
   */
  readonly inputFiles?: ReadonlyArray<string>;
}

const tool = (
  options: StaticOptions,
  name: "tsc" | "eslint" | "depcruise",
  args: ReadonlyArray<string>,
) => runTool({ tool: name, args, cwd: options.root });

const outcome = (
  options: StaticOptions,
  name: string,
  result: ToolResult,
  parsed: Parsed,
): ReadonlyArray<Finding> => judge(options.root, name, result, parsed);

const tscFindings = (options: StaticOptions) =>
  Effect.forEach(options.tsconfigs ?? ["tsconfig.json"], (config) =>
    tool(options, "tsc", ["--noEmit", "--pretty", "false", "-p", config]).pipe(
      Effect.map((result) =>
        outcome(options, "tsc", result, parseTsc(options.root, result.stdout)),
      ),
    ),
  ).pipe(Effect.map((all) => all.flat()));

const eslintIn = (options: StaticOptions, dir: string, paths: ReadonlyArray<string>) =>
  runTool({
    tool: "eslint",
    args: ["-f", "json", ...paths],
    cwd: dir === "." ? options.root : `${options.root}/${dir}`,
  }).pipe(
    Effect.map((result) =>
      outcome(options, "eslint", result, parseEslint(options.root, result.stdout)),
    ),
  );

const eslintFindings = (options: StaticOptions) =>
  Effect.forEach(
    options.lintProjects ?? [{ dir: ".", paths: options.lintPaths ?? ["."] }],
    (project) => eslintIn(options, project.dir, project.paths),
  ).pipe(Effect.map((all) => all.flat()));

const depcruiseFindings = (options: StaticOptions) =>
  tool(options, "depcruise", [
    "--output-type",
    "json",
    "--config",
    options.depcruiseConfig ?? ".dependency-cruiser.cjs",
    ...(options.depcruisePaths ?? ["src"]),
  ]).pipe(
    Effect.map((result) =>
      outcome(options, "depcruise", result, parseDepcruise(options.root, result.stdout)),
    ),
  );

const inputFilesOf = (options: StaticOptions): ReadonlyArray<string> =>
  options.inputFiles ?? [
    "pnpm-lock.yaml",
    "package.json",
    "tsconfig.base.json",
    "eslint.config.js",
    options.depcruiseConfig ?? ".dependency-cruiser.cjs",
    ...(options.tsconfigs ?? ["tsconfig.json"]),
    ...(options.lintProjects ?? []).flatMap((project) =>
      project.dir === "." ? [] : [`${project.dir}/package.json`, `${project.dir}/eslint.config.js`],
    ),
  ];

/**
 * The `static` stage: `tsc --noEmit`, eslint and dependency-cruiser, each through the `ToolRunner`.
 * Findings are repo-relative and sorted; a failing exit with no finding still fails the stage.
 * Inputs are the lockfile, `package.json` (the pinned tool versions) and every config the tools read.
 */
export const staticStage = (options: StaticOptions): Stage => ({
  name: "static",
  inputs: () => Effect.map(filesDigest(options.root, inputFilesOf(options)), (digest) => [digest]),
  run: () =>
    Effect.gen(function* () {
      const tsc = yield* tscFindings(options);
      const eslint = yield* eslintFindings(options);
      const depcruise = yield* depcruiseFindings(options);

      return yield* finish(options.root, "static", [...tsc, ...eslint, ...depcruise], {
        tsc: tsc.length,
        eslint: eslint.length,
        depcruise: depcruise.length,
      });
    }),
});
