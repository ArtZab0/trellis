import { engines, type LoadedRule, loadRules, locate, rebaseline, runRules } from "@trellis/rules";
import type { Violation } from "@trellis/rules";
import type { Baseline } from "@trellis/schema";
import { Effect, FileSystem, Option, Path, Result, Schema } from "effect";
import { ConfigError, defineCommand, type Report } from "../registry.js";

const Args = Schema.Struct({
  root: Schema.optionalKey(Schema.String),
  rules: Schema.optionalKey(Schema.String),
});

/** Directories never listed, at any depth: dependencies, build output, tool state and coverage. */
const skipped: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  ".git",
  ".turbo",
  ".claude",
  "coverage",
  ".vitest",
]);

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const config = (message: string) => new ConfigError({ message });

type Fs = FileSystem.FileSystem;

/** The files under one directory entry: none for a symbolic link (never followed) or a special file. */
const entryFiles = (
  root: string,
  entry: string,
): Effect.Effect<ReadonlyArray<string>, ConfigError, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = `${root}/${entry}`;
    const isLink = yield* fs.readLink(path).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (isLink) return [];
    const info = yield* fs
      .stat(path)
      .pipe(Effect.mapError((e) => config(`cannot read ${path}: ${e.message}`)));
    if (info.type === "File") return [entry];
    return info.type === "Directory" ? yield* listFiles(root, entry) : [];
  });

/**
 * Every file under `root` (root-relative posix paths, sorted), skipping `skipped` directories and
 * symbolic links (neither followed nor listed, so a broken link is ignored). A directory that
 * cannot be listed is a `ConfigError` naming it.
 */
const listFiles = (root: string, rel = ""): Effect.Effect<ReadonlyArray<string>, ConfigError, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const here = rel === "" ? root : `${root}/${rel}`;
    const names = yield* fs
      .readDirectory(here)
      .pipe(Effect.mapError((e) => config(`cannot list ${here}: ${e.message}`)));
    const nested = yield* Effect.forEach(
      [...names].filter((n) => !skipped.has(n)).sort(cmp),
      (name) => entryFiles(root, rel === "" ? name : `${rel}/${name}`),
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

/**
 * Writes each baseline whose content differs from the loaded one (to `<path>.tmp`, then a
 * rename); returns what changed. A failure names the baselines already written.
 */
const writeChanged = (
  rules: ReadonlyArray<LoadedRule>,
  shrunk: ReadonlyArray<Baseline>,
): Effect.Effect<ReadonlyArray<Change>, ConfigError, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const changes: Change[] = [];
    const written: string[] = [];
    for (const next of shrunk) {
      const rule = rules.find((r) => r.pkg.id === next.rule);
      if (rule === undefined || Option.isNone(rule.baseline) || rule.pkg.baseline === undefined) {
        continue;
      }
      if (canonical(rule.baseline.value) === canonical(next)) continue;
      const path = `${rule.dir}/${rule.pkg.baseline}`;
      const done = written.length === 0 ? "none" : written.join(", ");
      yield* fs.writeFileString(`${path}.tmp`, canonical(next)).pipe(
        Effect.andThen(fs.rename(`${path}.tmp`, path)),
        Effect.mapError((e) =>
          config(`cannot write ${path}: ${e.message}. Baselines already written: ${done}.`),
        ),
      );
      written.push(path);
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
    const result = yield* Effect.result(
      rebaseline(located, loaded.rules, report.covered, new Set(files)),
    );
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
      const given = (args.rules ?? "").split(",").filter((d) => d !== "");
      if (args.rules !== undefined && given.length === 0) {
        return yield* config("trellis rules rebaseline: --rules needs at least one directory");
      }
      const dirs =
        args.rules === undefined
          ? [`${root}/rules`, `${root}/packages/stack-ts/rules`]
          : given.map((d) => path.resolve(context.cwd, d));
      return yield* rebaselineAll(root, dirs);
    }).pipe(Effect.provide(Path.layer)),
});
