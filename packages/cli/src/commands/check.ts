import { configContract, loadContract } from "@trellis/core";
import {
  applyBaselines,
  loadRules,
  locate,
  lockedRuleIds,
  makeEngines,
  type RuleReport,
  runRules,
  serializeReport,
  type Violation,
} from "@trellis/rules";
import { stackTsOxlintPlugins } from "@trellis/stack-ts";
import { Effect, FileSystem, Path, Schema } from "effect";
import { minimatch } from "minimatch";
import { cmp, listFiles } from "../files.js";
import { ConfigError, defineCommand, type Report } from "../registry.js";

const Args = Schema.Struct({ root: Schema.optionalKey(Schema.String) });

const config = (message: string) => new ConfigError({ message });

const mapped = <A, E extends { readonly message: string }, R>(e: Effect.Effect<A, E, R>) =>
  e.pipe(Effect.mapError((x) => config(x.message)));

const byPosition = (a: Violation, b: Violation): number =>
  cmp(a.file, b.file) ||
  a.line - b.line ||
  a.col - b.col ||
  cmp(a.rule, b.rule) ||
  cmp(a.message, b.message);

const line = (v: Violation): string =>
  `${v.file}:${String(v.line)}:${String(v.col)} ${v.rule} ${v.message}`;

const strip = (glob: string): string => glob.replace(/^(?:\.\/)+/, "");

const hits = (glob: string, file: string): boolean => minimatch(file, strip(glob), { dot: true });

const excluded = (globs: ReadonlyArray<string>, file: string): boolean =>
  globs.some((g) => hits(g, file));

interface Outcome {
  readonly report: RuleReport;
  readonly files: number;
  readonly baselined: number;
  readonly missing: ReadonlyArray<string>;
  readonly exclude: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
}

const text = (o: Outcome): string => {
  const found = [...o.report.violations].sort(byPosition);
  const places = new Set(found.map((v) => v.file)).size;
  const head =
    found.length === 0
      ? "No violations"
      : `${String(found.length)} violation(s) in ${String(places)} file(s)`;
  return [
    ...found.map(line),
    ...o.missing.map((id) => `missing locked rule: ${id}`),
    ...o.warnings,
    `${head}; ${String(o.baselined)} baselined; ${String(o.report.rules.length)} rule(s) over ${String(o.files)} file(s).`,
    o.exclude.length === 0 ? "Excluded: none" : `Excluded: ${o.exclude.join(", ")}`,
  ].join("\n");
};

/**
 * The JSON answer: `{ ok, report, missingLockedRules, baselined, files, exclude, warnings }`. `report` is
 * `serializeReport` of the run, its `violations` being the ones not covered by a baseline.
 */
const render = (o: Outcome): Effect.Effect<Report, ConfigError> =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))(serializeReport(o.report)).pipe(
    mapped,
    Effect.map((report) => ({
      ok: o.report.violations.length === 0 && o.missing.length === 0,
      text: text(o),
      json: {
        ok: o.report.violations.length === 0 && o.missing.length === 0,
        report,
        missingLockedRules: [...o.missing],
        baselined: o.baselined,
        files: o.files,
        exclude: [...o.exclude],
        warnings: [...o.warnings],
      },
    })),
  );

const check = (root: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const loadedConfig = yield* mapped(
      loadContract(configContract, `${root}/.trellis/trellis.yaml`),
    );
    const exclude = loadedConfig.rules?.exclude ?? [];
    const dirs = (loadedConfig.rules?.dirs ?? ["rules"]).map((d) => path.resolve(root, d));
    yield* requireDirs(loadedConfig.rules?.dirs ?? ["rules"], dirs);
    const loaded = yield* loadRules(dirs);
    if (loaded.errors.length > 0) {
      return yield* config(loaded.errors.map((e) => `${e.message}. ${e.fix}`).join("\n"));
    }
    const all = yield* listFiles(root);
    const files = all.filter((f) => !excluded(exclude, f));
    if (files.length === 0) {
      return yield* config(
        `no files to check (rules.exclude removed all ${String(all.length)} files)`,
      );
    }
    const warnings = exclude
      .filter((g) => !all.some((f) => hits(g, f)))
      .map((g) => `warning: exclude pattern "${g}" matched no file`);
    const report = yield* mapped(runRules(loaded.rules, files, { root }));
    const located = yield* mapped(locate(report, root));
    const results = applyBaselines(located, loaded.rules, report.covered, new Set(files));
    const fresh = results.flatMap((r) => r.newViolations);
    const ids = new Set(loaded.rules.map((r) => r.pkg.id));
    return yield* render({
      report: { ...report, violations: fresh },
      files: files.length,
      baselined: report.violations.length - fresh.length,
      missing: lockedRuleIds.filter((id) => !ids.has(id)).sort(cmp),
      exclude,
      warnings,
    });
  }).pipe(Effect.provide(makeEngines({ plugins: stackTsOxlintPlugins })));

/** Each configured rules dir must exist and be a directory; the first that is not is named. */
const requireDirs = (
  given: ReadonlyArray<string>,
  resolved: ReadonlyArray<string>,
): Effect.Effect<void, ConfigError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    for (const [i, dir] of resolved.entries()) {
      const info = yield* Effect.option(fs.stat(dir));
      if (info._tag === "None" || info.value.type !== "Directory") {
        return yield* config(
          `rules.dirs entry "${given[i] ?? dir}" does not exist or is not a directory`,
        );
      }
    }
  });

/** A defect inside an engine (an uncaught exception) becomes a config-class failure, exit 2. */
const defectMessage = (defect: unknown): string => {
  const text = defect instanceof Error ? defect.message : String(defect);
  return `trellis check: a rule engine crashed: ${text.split("\n")[0] ?? ""}`.slice(0, 300);
};

/**
 * `trellis check`: runs the project's rules (`rules.dirs` of `.trellis/trellis.yaml`, default
 * `rules`) over every file under `--root` except `rules.exclude`. Fails on a violation not in a
 * baseline, or when a locked rule is not loaded.
 */
export const checkCommand = defineCommand({
  name: "check",
  summary: "Run the project's rules (--root <dir>); exit 1 on violations or a missing locked rule",
  args: Args,
  run: (args, context) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      return yield* check(path.resolve(context.cwd, args.root ?? "."));
    }).pipe(
      Effect.catchDefect((d) => Effect.fail(config(defectMessage(d)))),
      Effect.provide(Path.layer),
    ),
});
