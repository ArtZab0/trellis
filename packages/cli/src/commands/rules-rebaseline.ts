import { engines, type LoadedRule, loadRules, locate, rebaseline, runRules } from "@trellis/rules";
import type { Violation } from "@trellis/rules";
import type { Baseline } from "@trellis/schema";
import { Effect, FileSystem, Option, Path, Result, Schema } from "effect";
import { ConfigError, defineCommand, type Report } from "../registry.js";

const Args = Schema.Struct({
  root: Schema.optionalKey(Schema.String),
  rules: Schema.optionalKey(Schema.String),
});

/** Directories never listed: dependencies, build output and tool state. */
const skipped: ReadonlySet<string> = new Set(["node_modules", "dist", ".git", ".turbo", ".claude"]);

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const config = (message: string) => new ConfigError({ message });

/**
 * Every file under `root` (root-relative posix paths, sorted), skipping `skipped` directories.
 * An entry that cannot be listed as a directory is taken to be a file; the engines then report
 * it if it cannot be read.
 */
const listFiles = (
  root: string,
  rel = "",
): Effect.Effect<ReadonlyArray<string>, ConfigError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const here = rel === "" ? root : `${root}/${rel}`;
    const names = yield* fs
      .readDirectory(here)
      .pipe(Effect.mapError((e) => config(`cannot list ${here}: ${e.message}`)));
    const nested = yield* Effect.forEach(
      [...names].filter((n) => !skipped.has(n)).sort(cmp),
      (name) =>
        Effect.gen(function* () {
          const entry = rel === "" ? name : `${rel}/${name}`;
          const children = yield* Effect.result(listFiles(root, entry));
          return Result.isSuccess(children) ? children.success : [entry];
        }),
    );
    return nested.flat();
  });

/** A baseline as canonical JSON: fixed key order, two-space indent, trailing newline. */
const canonical = (b: Baseline): string =>
  `${JSON.stringify(
    {
      version: b.version,
      rule: b.rule,
      count: b.count,
      locations: b.locations.map((l) => ({ file: l.file, hash: l.hash })),
    },
    null,
    2,
  )}\n`;

const growth = (violations: ReadonlyArray<Violation>): Report => {
  const lines = violations.map((v) => `${v.file}:${String(v.line)}:${String(v.col)} ${v.rule}`);
  return {
    ok: false,
    text: [
      `Refusing to rebaseline: ${String(violations.length)} new violation(s) not in a baseline. Nothing was written.`,
      ...lines.map((l) => `  ${l}`),
      "Fix them. Growing a baseline means editing baseline.json by hand (tier 3).",
    ].join("\n"),
    json: { grown: lines },
  };
};

interface Change {
  readonly rule: string;
  readonly before: number;
  readonly after: number;
}

const summary = (changes: ReadonlyArray<Change>, baselines: number): Report => ({
  ok: true,
  text:
    changes.length === 0
      ? `Nothing to rebaseline: ${String(baselines)} baseline(s) already match the code.`
      : changes.map((c) => `${c.rule}: ${String(c.before)} → ${String(c.after)}`).join("\n"),
  json: { changed: changes.map((c) => ({ ...c })) },
});

/** Writes each baseline whose content differs from the loaded one; returns what changed. */
const writeChanged = (
  rules: ReadonlyArray<LoadedRule>,
  shrunk: ReadonlyArray<Baseline>,
): Effect.Effect<ReadonlyArray<Change>, ConfigError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const changes: Change[] = [];
    for (const next of shrunk) {
      const rule = rules.find((r) => r.pkg.id === next.rule);
      if (rule === undefined || Option.isNone(rule.baseline) || rule.pkg.baseline === undefined) {
        continue;
      }
      if (canonical(rule.baseline.value) === canonical(next)) continue;
      const path = `${rule.dir}/${rule.pkg.baseline}`;
      yield* fs
        .writeFileString(path, canonical(next))
        .pipe(Effect.mapError((e) => config(`cannot write ${path}: ${e.message}`)));
      changes.push({ rule: next.rule, before: rule.baseline.value.count, after: next.count });
    }
    return changes.sort((a, b) => cmp(a.rule, b.rule));
  });

const mapped = <A, E extends { readonly message: string }, R>(e: Effect.Effect<A, E, R>) =>
  e.pipe(Effect.mapError((x) => config(x.message)));

const rebaselineAll = (
  root: string,
  dirs: ReadonlyArray<string>,
): Effect.Effect<Report, ConfigError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const loaded = yield* loadRules(dirs);
    if (loaded.errors.length > 0) {
      return yield* config(loaded.errors.map((e) => `${e.message}. ${e.fix}`).join("\n"));
    }
    const files = yield* listFiles(root);
    const report = yield* mapped(runRules(loaded.rules, files, { root }));
    const located = yield* mapped(locate(report, root));
    const result = yield* Effect.result(rebaseline(located, loaded.rules, report.covered));
    if (Result.isFailure(result)) return growth(result.failure.violations);
    const changes = yield* writeChanged(loaded.rules, result.success);
    return summary(changes, result.success.length);
  }).pipe(Effect.provide(engines));

/**
 * `trellis rules rebaseline`: shrinks each rule's baseline.json after violations are fixed. It
 * runs every rule over every file under `--root`, so every scope is fully covered.
 */
export const rulesRebaselineCommand = defineCommand({
  name: "rules rebaseline",
  summary:
    "Shrink baseline.json files (--root <dir>, --rules <dir>[,<dir>...]); never adds violations; a rule without a baseline field is never given one",
  args: Args,
  run: (args, context) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = path.resolve(context.cwd, args.root ?? ".");
      const dirs =
        args.rules === undefined
          ? [`${root}/rules`, `${root}/packages/stack-ts/rules`]
          : args.rules
              .split(",")
              .filter((d) => d !== "")
              .map((d) => path.resolve(context.cwd, d));
      return yield* rebaselineAll(root, dirs);
    }).pipe(Effect.provide(Path.layer)),
});
