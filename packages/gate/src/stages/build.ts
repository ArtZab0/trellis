import { type Finding, sha256 } from "@trellis/schema";
import { Effect } from "effect";
import type { Stage, StageResult, StageSummary } from "../stage.js";
import { runTool, tempDirToken } from "../tool-runner.js";
import {
  cleanText,
  judge,
  type Parsed,
  relativize,
  sortFindings,
  stripAnsi,
} from "./exit-rules.js";
import { digestInputs, readOrMarker } from "./input-digests.js";
import { type WorkspacePackage, workspacePackages } from "./workspace.js";

/** The only build script this stage can redirect to a temp directory. */
export const supportedBuildScript = "tsc -p tsconfig.json";

const located = /^(.+?)\((\d+),\d+\): (?:error|warning) (TS\d+): (.*)$/;
const unlocated = /^(?:error|warning) (TS\d+): (.*)$/;

const diagnostic = (root: string, line: string): ReadonlyArray<Finding> => {
  const at = located.exec(line);

  if (at?.[1] !== undefined && at[3] !== undefined) {
    return [
      {
        message: cleanText(root, at[4] ?? ""),
        file: relativize(root, at[1]),
        line: Math.max(1, Number(at[2])),
        rule: at[3],
      },
    ];
  }

  const bare = unlocated.exec(line);

  return bare?.[1] === undefined
    ? []
    : [{ message: cleanText(root, bare[2] ?? ""), rule: bare[1] }];
};

/** Findings from `tsc --pretty false` output: one per diagnostic line. Empty output is a clean build. */
export const parseBuildTsc = (root: string, stdout: string): Parsed => ({
  parsed: true,
  findings: stripAnsi(stdout)
    .split("\n")
    .flatMap((line) => diagnostic(root, line.trimEnd())),
});

const tscArgs = (dir: string): ReadonlyArray<string> => [
  "-p",
  dir === "." ? "tsconfig.json" : `${dir}/tsconfig.json`,
  "--pretty",
  "false",
  "--outDir",
  `${tempDirToken}/out`,
];

const buildOne = (root: string, one: WorkspacePackage) =>
  Effect.map(
    one.scripts["build"] === supportedBuildScript
      ? runTool({ tool: "tsc", args: tscArgs(one.dir), cwd: root, tempDir: true })
      : Effect.succeed(undefined),
    (result): ReadonlyArray<Finding> => {
      if (result === undefined) {
        return [
          {
            message: `build script is not "${supportedBuildScript}"; the gate builds only that`,
            file: `${one.dir === "." ? "" : `${one.dir}/`}package.json`,
            rule: "unsupported-build-script",
          },
        ];
      }

      const forJudge = {
        ...result,
        stderr: result.stderr.trim() === "" ? result.stdout : result.stderr,
      };

      return judge("tsc", root, forJudge, parseBuildTsc(root, result.stdout));
    },
  );

const verdictOf = (built: number, found: ReadonlyArray<Finding>): StageResult => {
  const findings = sortFindings(found);
  const summary: StageSummary = { packages: built };

  return findings.length === 0
    ? { verdict: "pass", summary }
    : {
        verdict: "fail",
        summary,
        what: `build: ${String(findings.length)} ${findings.length === 1 ? "error" : "errors"}`,
        findings,
        repro: { inputs: {} },
      };
};

const buildable = (packages: ReadonlyArray<WorkspacePackage>) =>
  packages.filter((one) => one.scripts["build"] !== undefined);

/**
 * The `build` stage: type-checks and emits every workspace package that has a `build` script.
 *
 * `turbo run build` cannot be used: turbo writes `.turbo/turbo-build.log` into each package even
 * with caching off, and `-- --outDir` would send every package to one directory. So each package
 * is built with `tsc -p <dir>/tsconfig.json --outDir {tempDir}/out`: the ToolRunner makes a fresh
 * temp directory per run and deletes it, and the project tree is never written. The build script
 * must be exactly `tsc -p tsconfig.json`; any other is a finding. Packages import each other
 * through their `dist` output, so the dependencies must already be built (as in `pnpm verify`).
 */
export const buildStage = (root: string): Stage => ({
  name: "build",
  inputs: () =>
    Effect.gen(function* () {
      const base = yield* digestInputs(
        root,
        ["pnpm-lock.yaml", "tsconfig.base.json", "tsconfig.json"],
        ["typescript"],
      );

      const packages = buildable(yield* workspacePackages(root));

      const configs = yield* Effect.forEach(packages, (one) =>
        Effect.map(
          readOrMarker(`${root}/${one.dir}/tsconfig.json`),
          (text) => `${one.dir}\n${text}`,
        ),
      );

      return [...base, sha256(configs.join("\n"))];
    }),
  run: () =>
    Effect.gen(function* () {
      const packages = buildable(yield* workspacePackages(root));
      const found = yield* Effect.forEach(packages, (one) => buildOne(root, one));

      return verdictOf(packages.length, found.flat());
    }),
});
