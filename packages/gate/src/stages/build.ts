import type { Finding } from "@trellis/schema";
import { Effect, Option, Schema } from "effect";
import type { Stage } from "../stage.js";
import { runTool, tempDirToken } from "../tool-runner.js";
import { cleanMessage, finish, judge, type Parsed, relativeTo, stripAnsi } from "./findings.js";
import { digestInputs, filesDigest } from "./input-digests.js";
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
        message: cleanMessage(root, at[4] ?? ""),
        file: relativeTo(root, at[1]),
        line: Math.max(1, Number(at[2])),
        rule: at[3],
      },
    ];
  }

  const bare = unlocated.exec(line);

  return bare?.[1] === undefined
    ? []
    : [{ message: cleanMessage(root, bare[2] ?? ""), rule: bare[1] }];
};

/** Findings from `tsc --pretty false` output: one per diagnostic line. Empty output is a clean build. */
export const parseBuildTsc = (root: string, stdout: string): Parsed => ({
  readable: true,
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

const ShownConfig = Schema.Struct({
  compilerOptions: Schema.optional(
    Schema.Struct({
      declarationDir: Schema.optional(Schema.String),
      tsBuildInfoFile: Schema.optional(Schema.String),
    }),
  ),
});

const decodeShown = Schema.decodeUnknownOption(Schema.fromJsonString(ShownConfig));

const configPath = (dir: string): string => `${dir === "." ? "" : `${dir}/`}tsconfig.json`;

const redirected = (shown: Schema.Schema.Type<typeof ShownConfig>): ReadonlyArray<string> =>
  (["declarationDir", "tsBuildInfoFile"] as const).filter(
    (name) => shown.compilerOptions?.[name] !== undefined,
  );

const unsupported = (dir: string, options: ReadonlyArray<string>): Finding => ({
  message: `${options.join(" and ")} set: the gate builds into a temp dir and cannot redirect it; remove it`,
  file: configPath(dir),
  rule: "unsupported-tsconfig",
});

const checkConfig = (root: string, one: WorkspacePackage) =>
  Effect.map(
    runTool({ tool: "tsc", args: ["-p", configPath(one.dir), "--showConfig"], cwd: root }),
    (result): ReadonlyArray<Finding> => {
      const shown = decodeShown(result.stdout);

      if (result.exitCode !== 0 || Option.isNone(shown)) {
        const found = parseBuildTsc(root, result.stdout).findings;

        return judge(root, "tsc", result, { findings: found, readable: false });
      }

      const options = redirected(shown.value);

      return options.length === 0 ? [] : [unsupported(one.dir, options)];
    },
  );

const emit = (root: string, one: WorkspacePackage) =>
  Effect.map(
    runTool({ tool: "tsc", args: tscArgs(one.dir), cwd: root, tempDir: true }),
    (result): ReadonlyArray<Finding> =>
      judge(root, "tsc", result, parseBuildTsc(root, result.stdout)),
  );

const buildOne = (root: string, one: WorkspacePackage) =>
  Effect.gen(function* () {
    if (one.scripts["build"] !== supportedBuildScript) {
      return [
        {
          message: `build script is not "${supportedBuildScript}"; the gate builds only that`,
          file: `${one.dir === "." ? "" : `${one.dir}/`}package.json`,
          rule: "unsupported-build-script",
        },
      ];
    }

    const config = yield* checkConfig(root, one);

    return config.length > 0 ? config : yield* emit(root, one);
  });

const buildable = (packages: ReadonlyArray<WorkspacePackage>) =>
  packages.filter((one) => one.scripts["build"] !== undefined);

/**
 * The `build` stage: type-checks and emits every workspace package that has a `build` script.
 *
 * `turbo run build` cannot be used: turbo writes `.turbo/turbo-build.log` into each package even
 * with caching off, and `-- --outDir` would send every package to one directory. So each package
 * is built with `tsc -p <dir>/tsconfig.json --outDir {tempDir}/out`: the ToolRunner makes a fresh
 * temp directory per run and deletes it, and the project tree is never written. The build script
 * must be exactly `tsc -p tsconfig.json`; any other is a finding. A config that sets
 * `declarationDir` or `tsBuildInfoFile` (found with `tsc --showConfig`) is a finding too, because
 * those would write the tree (`tsc` cannot override them without also forcing `declaration` or
 * `incremental`); the other outputs default to the `--outDir`. Packages import each other
 * through their `dist` output, so the dependencies must already be built (as in `pnpm verify`).
 */
export const buildStage = (root: string): Stage => ({
  name: "build",
  inputs: () =>
    Effect.gen(function* () {
      const base = yield* digestInputs(
        root,
        ["pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json"],
        ["typescript"],
      );

      const packages = buildable((yield* workspacePackages(root)).packages);

      const files = [
        "package.json",
        "tsconfig.json",
        ...packages.flatMap((one) => [`${one.dir}/package.json`, `${one.dir}/tsconfig.json`]),
      ];

      return [...base, yield* filesDigest(root, files)];
    }),
  run: () =>
    Effect.gen(function* () {
      const found = yield* workspacePackages(root);
      const packages = buildable(found.packages);
      const built = yield* Effect.forEach(packages, (one) => buildOne(root, one));

      return yield* finish(root, "build", [...found.problems, ...built.flat()], {
        packages: packages.length,
      });
    }),
});
