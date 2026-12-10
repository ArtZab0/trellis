import { Effect, FileSystem, Path } from "effect";
import { configContract, loadContract } from "@trellis/core";
import {
  applyBaselines,
  loadRules,
  locate,
  lockedRuleIds,
  makeEngines,
  type OxlintPlugin,
  runRules,
  type Violation,
} from "@trellis/rules";
import type { Finding } from "@trellis/schema";
import type { Stage } from "../stage.js";
import { cleanMessage, cmp, finish } from "./findings.js";
import { filesDigest, treeDigest } from "./input-digests.js";
import { isExcluded, listFiles } from "./stack-rules-files.js";

/** What the `stack-rules` stage checks. */
export interface StackRulesOptions {
  /** The project directory; it holds `.trellis/trellis.yaml`. */
  readonly root: string;
  /** The oxlint JS plugins to register (the stack's vendored plugins, from `@trellis/stack-ts/live/plugins`). */
  readonly plugins: ReadonlyArray<OxlintPlugin>;
}

const failure = (root: string, rule: string, message: string): ReadonlyArray<Finding> => [
  { message: cleanMessage(root, message), rule },
];

const fromViolation = (v: Violation): Finding => {
  const base = { message: v.message, file: v.file, line: Math.max(1, v.line), rule: v.rule };

  return v.fix === undefined ? base : { ...base, fix: v.fix };
};

const findingsOf = (options: StackRulesOptions) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const root = options.root;
    const config = yield* loadContract(configContract, `${root}/.trellis/trellis.yaml`);
    const exclude = config.rules?.exclude ?? [];
    const dirs = (config.rules?.dirs ?? ["rules"]).map((dir) => path.resolve(root, dir));
    const loaded = yield* loadRules(dirs);

    if (loaded.errors.length > 0) {
      return loaded.errors.map(
        (e): Finding => ({
          message: cleanMessage(root, `${e.message}. ${e.fix}`),
          rule: "rule-load-error",
        }),
      );
    }

    const files = (yield* listFiles(root)).filter((f) => !isExcluded(exclude, f));
    const report = yield* runRules(loaded.rules, files, { root });
    const located = yield* locate(report, root);
    const results = applyBaselines(located, loaded.rules, report.covered, new Set(files));
    const ids = new Set(loaded.rules.map((r) => r.pkg.id));

    const missing = lockedRuleIds
      .filter((id) => !ids.has(id))
      .sort(cmp)
      .map(
        (id): Finding => ({
          message: `locked rule ${id} is not loaded`,
          rule: "missing-locked-rule",
        }),
      );

    return [...results.flatMap((r) => r.newViolations).map(fromViolation), ...missing];
  }).pipe(
    Effect.catchDefect((defect) =>
      Effect.succeed(
        failure(
          options.root,
          "rule-engine-crash",
          defect instanceof Error ? defect.message : String(defect),
        ),
      ),
    ),
    Effect.catch((error: { readonly message: string }) =>
      Effect.succeed(failure(options.root, "config-error", error.message)),
    ),
    Effect.provide(Path.layer),
    Effect.provide(makeEngines({ plugins: options.plugins })),
  );

const ruleDirsOf = (root: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const config = yield* loadContract(configContract, `${root}/.trellis/trellis.yaml`);

    return (config.rules?.dirs ?? ["rules"]).map((dir) => path.resolve(root, dir));
  }).pipe(
    Effect.catch(() => Effect.succeed([`${root}/rules`])),
    Effect.provide(Path.layer),
  );

const pluginDirOf = (plugin: OxlintPlugin) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const start = path.dirname(plugin.entry);

    const climb = (dir: string): Effect.Effect<string> =>
      Effect.gen(function* () {
        const has = yield* fs
          .exists(path.join(dir, "package.json"))
          .pipe(Effect.orElseSucceed(() => false));

        const up = path.dirname(dir);

        return has ? dir : up === dir ? start : yield* climb(up);
      });

    return yield* climb(start);
  }).pipe(Effect.provide(Path.layer));

const inputsOf = (options: StackRulesOptions) =>
  Effect.gen(function* () {
    const root = options.root;
    const rules = yield* treeDigest(yield* ruleDirsOf(root));
    const plugins = yield* treeDigest(yield* Effect.forEach(options.plugins, pluginDirOf));

    const files = yield* filesDigest(root, [
      "pnpm-lock.yaml",
      "package.json",
      ".trellis/trellis.yaml",
      ".trellis/constitution.yaml",
    ]);

    return [files, rules, plugins];
  });

/**
 * The `stack-rules` stage: runs the project's rules (`rules.dirs` of `.trellis/trellis.yaml`) over
 * every file except `rules.exclude`, through `@trellis/rules` as a library (the path `trellis check`
 * uses). Every violation not covered by a baseline is a finding. It spawns no tool through the
 * `ToolRunner`; a rule-load, config or engine failure is a finding too. Inputs are digests of the
 * lockfile, `package.json`, the config and constitution, every file under `rules.dirs`, and the
 * sources of the oxlint plugins.
 */
export const stackRulesStage = (options: StackRulesOptions): Stage => ({
  name: "stack-rules",
  inputs: () => inputsOf(options),
  run: () =>
    Effect.flatMap(findingsOf(options), (findings) =>
      finish(options.root, "stack-rules", findings, { violations: findings.length }),
    ),
});
