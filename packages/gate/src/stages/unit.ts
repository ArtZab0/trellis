import type { Finding } from "@trellis/schema";
import { Effect } from "effect";
import type { Stage, StageResult, StageSummary } from "../stage.js";
import { runTool } from "../tool-runner.js";
import { judge, sortFindings } from "./exit-rules.js";
import { digestInputs } from "./input-digests.js";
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
        findings: judge("vitest", root, result, parsed),
        tests: parsed.tests,
        files: parsed.files,
      };
    },
  );

const total = (runs: ReadonlyArray<PackageRun>, key: "tests" | "files"): number =>
  runs.reduce((sum, run) => sum + run[key], 0);

const verdictOf = (runs: ReadonlyArray<PackageRun>): StageResult => {
  const findings = sortFindings(runs.flatMap((run) => run.findings));
  const summary: StageSummary = { tests: total(runs, "tests"), files: total(runs, "files") };

  return findings.length === 0
    ? { verdict: "pass", summary }
    : {
        verdict: "fail",
        summary,
        what: `vitest: ${String(findings.length)} failing ${findings.length === 1 ? "finding" : "findings"}`,
        findings,
        repro: { inputs: {} },
      };
};

/**
 * The `unit` stage: runs every test, one `vitest run` per workspace package that has a `test`
 * script (a root with no `pnpm-workspace.yaml` is one package), each in its own directory because
 * package tests expect their package as cwd.
 *
 * Reporter: `tap-flat`, not `json`. vitest 5's json (and junit) reporter writes
 * `.vitest/json/output.json` in the project; `--outputFile.json=/dev/stdout` fails with ENXIO
 * because the ToolRunner's stdout is a socket. TAP prints to stdout, so the project tree is not
 * written (caches are off too). `--passWithNoTests` lets a package without test files pass.
 */
export const unitStage = (root: string): Stage => ({
  name: "unit",
  inputs: () =>
    digestInputs(root, ["pnpm-lock.yaml", "vitest.config.ts", "vitest.config.js"], ["vitest"]),
  run: () =>
    Effect.gen(function* () {
      const packages = yield* workspacePackages(root);
      const tested = packages.filter((one) => one.dir === "." || one.scripts["test"] !== undefined);
      const runs = yield* Effect.forEach(tested, (one) => runPackage(root, one.dir));

      return verdictOf(runs);
    }),
});
