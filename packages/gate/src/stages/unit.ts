import type { Finding } from "@trellis/schema";
import { Effect } from "effect";
import type { Stage } from "../stage.js";
import { runTool } from "../tool-runner.js";
import { finish, judge } from "./findings.js";
import { digestInputs, filesDigest } from "./input-digests.js";
import { parseTap } from "./tap.js";
import { workspacePackages } from "./workspace.js";

/** Findings from vitest's TAP report: one per failed test, one per test file that could not run. */
export const parseVitest = parseTap;

const vitestArgs = [
  "run",
  "--passWithNoTests",
  "--reporter=tap-flat",
  "--no-cache",
  "--no-fsModuleCache",
] as const;

interface PackageRun {
  readonly findings: ReadonlyArray<Finding>;
  readonly tests: number;
  readonly files: number;
}

const runPackage = (root: string, dir: string) =>
  Effect.map(
    runTool({ tool: "vitest", args: vitestArgs, cwd: dir === "." ? root : `${root}/${dir}` }),
    (result): PackageRun => {
      const parsed = parseTap(root, dir, result.stdout);

      return {
        findings: judge(root, "vitest", result, parsed),
        tests: parsed.tests,
        files: parsed.files,
      };
    },
  );

const total = (runs: ReadonlyArray<PackageRun>, key: "tests" | "files"): number =>
  runs.reduce((sum, run) => sum + run[key], 0);

const noTests: Finding = {
  message: "no test ran in any workspace package",
  rule: "no-tests",
};

const verdictOf = (
  root: string,
  runs: ReadonlyArray<PackageRun>,
  problems: ReadonlyArray<Finding>,
) => {
  const tests = total(runs, "tests");

  const found = [...problems, ...runs.flatMap((run) => run.findings)];

  return finish(root, "unit", found.length === 0 && tests === 0 ? [noTests] : found, {
    tests,
    files: total(runs, "files"),
  });
};

const configNames = [
  "vitest.config.ts",
  "vitest.config.js",
  "vitest.config.mts",
  "vitest.config.mjs",
];

const inDir = (dir: string, name: string): string => (dir === "." ? name : `${dir}/${name}`);

/**
 * The `unit` stage: runs every test, one `vitest run` per workspace package that has a `test`
 * script (a root with no `pnpm-workspace.yaml` is one package), each in its own directory because
 * package tests expect their package as cwd. A workspace that cannot be read is a failure, and so
 * is a repo where no test ran at all.
 *
 * Reporter: `tap-flat`, not `json`. vitest 5's json (and junit) reporter writes
 * `.vitest/json/output.json` in the project; `--outputFile.json=/dev/stdout` fails with ENXIO
 * because the ToolRunner's stdout is a socket. TAP prints to stdout, so the project tree is not
 * written (caches are off too). `--passWithNoTests` lets one package without test files pass; the
 * repo-wide `no-tests` finding catches the case where nothing ran anywhere.
 *
 * Inputs: lockfile, workspace file, pinned vitest version, and one digest over the root's and
 * every package's `package.json` and vitest config.
 */
export const unitStage = (root: string): Stage => ({
  name: "unit",
  inputs: () =>
    Effect.gen(function* () {
      const base = yield* digestInputs(root, ["pnpm-lock.yaml", "pnpm-workspace.yaml"], ["vitest"]);
      const dirs = [".", ...(yield* workspacePackages(root)).packages.map((one) => one.dir)];

      const files = dirs.flatMap((dir) =>
        ["package.json", ...configNames].map((name) => inDir(dir, name)),
      );

      return [...base, yield* filesDigest(root, files)];
    }),
  run: () =>
    Effect.gen(function* () {
      const found = yield* workspacePackages(root);

      const tested = found.packages.filter(
        (one) => one.dir === "." || one.scripts["test"] !== undefined,
      );

      const runs = yield* Effect.forEach(tested, (one) => runPackage(root, one.dir));

      return yield* verdictOf(root, runs, found.problems);
    }),
});
