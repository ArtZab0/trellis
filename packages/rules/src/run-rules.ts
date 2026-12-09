import { Data, Effect, Path } from "effect";
import { minimatch } from "minimatch";
import { renderMessage } from "./message.js";
import { EngineNotRegistered } from "./test-rule.js";
import { type Engine, EngineError, Engines, type LoadedRule, type Violation } from "./types.js";

/** The files a run covered for one rule: root-relative posix paths, sorted. */
export interface RuleCoverage {
  readonly rule: string;
  readonly files: ReadonlyArray<string>;
}

/**
 * The result of running rules over files: sorted violations, the sorted ids that ran and, per
 * rule, the files the run passed to its engine that are in the rule's scope (sorted by rule, then
 * file). A baseline entry can only be called fixed if its file is covered.
 */
export interface RuleReport {
  readonly violations: ReadonlyArray<Violation>;
  readonly rules: ReadonlyArray<string>;
  readonly covered: ReadonlyArray<RuleCoverage>;
}

const cmp = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0);

const compareViolations = (a: Violation, b: Violation): number =>
  cmp(a.file, b.file) ||
  cmp(a.line, b.line) ||
  cmp(a.col, b.col) ||
  cmp(a.rule, b.rule) ||
  cmp(a.message, b.message) ||
  cmp(a.fix ?? "", b.fix ?? "");

const canonicalViolation = (v: Violation) => {
  const base = { rule: v.rule, file: v.file, line: v.line, col: v.col, message: v.message };

  return v.fix === undefined ? base : { ...base, fix: v.fix };
};

/** Canonical JSON for a report: fixed key order, sorted contents, two-space indent, trailing newline. */
export const serializeReport = (report: RuleReport): string =>
  `${JSON.stringify(
    {
      rules: [...report.rules].sort(cmp),
      covered: [...report.covered]
        .sort((a, b) => cmp(a.rule, b.rule))
        .map((c) => ({ rule: c.rule, files: [...c.files].sort(cmp) })),
      violations: [...report.violations].sort(compareViolations).map(canonicalViolation),
    },
    undefined,
    2,
  )}\n`;

/** Where a run happens: scope globs match paths relative to `root`. */
export interface RunOptions {
  readonly root: string;
}

/** An input file is not under the run root, so its scope cannot be decided. */
export class FileOutsideRoot extends Data.TaggedError("FileOutsideRoot")<{
  readonly file: string;
  readonly root: string;
  readonly message: string;
  readonly fix: string;
}> {}

const stripDotSlash = (glob: string): string => glob.replace(/^(?:\.\/)+/, "");

const matches = (rule: LoadedRule, rel: string): boolean => {
  const { include, exclude } = rule.pkg.scope;
  const hit = (glob: string) => minimatch(rel, stripDotSlash(glob), { dot: true });

  return include.some(hit) && !(exclude ?? []).some(hit);
};

const unknownRule = (engine: string, v: Violation) =>
  new EngineError({
    engine,
    message: `engine ${engine} reported a violation of rule ${v.rule}, which it was not asked to run`,
  });

interface Paths {
  readonly abs: (file: string) => string;
  readonly rel: (file: string) => string;
  readonly outside: (file: string) => boolean;
}

const pathsFor = (path: Path.Path, root: string): Paths => {
  const abs = (file: string) => path.resolve(root, file);

  return {
    abs,
    rel: (file) => path.relative(root, abs(file)).split(path.sep).join("/"),
    outside: (file) => {
      const r = path.relative(root, abs(file));

      return r === ".." || r.startsWith(`..${path.sep}`) || path.isAbsolute(r);
    },
  };
};

const groupByEngine = (rules: ReadonlyArray<LoadedRule>): ReadonlyMap<string, LoadedRule[]> => {
  const groups = new Map<string, LoadedRule[]>();

  for (const rule of [...rules].sort((a, b) => cmp(a.pkg.id, b.pkg.id))) {
    groups.set(rule.pkg.engine, [...(groups.get(rule.pkg.engine) ?? []), rule]);
  }

  return groups;
};

interface GroupRun {
  readonly violations: ReadonlyArray<Violation>;
  readonly covered: ReadonlyArray<RuleCoverage>;
}

const runGroup = (
  engine: Engine,
  group: ReadonlyArray<LoadedRule>,
  sortedFiles: ReadonlyArray<string>,
  options: RunOptions & { readonly paths: Paths },
): Effect.Effect<GroupRun, EngineError> =>
  Effect.gen(function* () {
    const { rel } = options.paths;
    const inScope = sortedFiles.filter((f) => group.some((r) => matches(r, rel(f))));

    const covered = group.map((r) => ({
      rule: r.pkg.id,
      files: [...new Set(inScope.flatMap((f) => (matches(r, rel(f)) ? [rel(f)] : [])))].sort(cmp),
    }));

    if (inScope.length === 0) return { violations: [], covered };
    const seen = yield* engine.run(group, inScope, { root: options.root });
    const violations: Violation[] = [];

    for (const v of seen) {
      const owner = group.find((r) => r.pkg.id === v.rule);

      if (owner === undefined) return yield* unknownRule(group[0]?.pkg.engine ?? engine.id, v);

      if (matches(owner, rel(v.file))) {
        violations.push({
          ...v,
          file: rel(v.file),
          message: renderMessage(owner.message, v.message),
        });
      }
    }

    return { violations, covered };
  });

/**
 * Groups `rules` by engine and calls each registered engine once. An engine gets only the
 * files (absolute, sorted, de-duplicated) that match some rule it runs; a violation is kept only
 * if its file is in scope for its own rule (`scope.include` and not `scope.exclude`, minimatch
 * against the posix path relative to `options.root`). Report paths are relative to the root; `covered` lists, per rule, the in-scope files it ran over.
 * A violation of a rule outside the engine's group is an `EngineError`; an input file outside
 * the root is `FileOutsideRoot`, raised before any engine runs.
 */
export const runRules = (
  rules: ReadonlyArray<LoadedRule>,
  files: ReadonlyArray<string>,
  options: RunOptions,
): Effect.Effect<
  RuleReport,
  EngineError | EngineNotRegistered | FileOutsideRoot,
  Engines | Path.Path
> =>
  Effect.gen(function* () {
    const engines = yield* Engines;
    const paths = pathsFor(yield* Path.Path, options.root);
    const bad = files.find(paths.outside);

    if (bad !== undefined) {
      return yield* new FileOutsideRoot({
        file: bad,
        root: options.root,
        message: `input file ${bad} is outside the run root ${options.root}`,
        fix: `Pass only files under ${options.root}, or change the root.`,
      });
    }

    const sortedFiles = [...new Set(files.map(paths.abs))].sort(cmp);
    const groups = groupByEngine(rules);
    const found: Violation[] = [];
    const covered: RuleCoverage[] = [];

    for (const id of [...groups.keys()].sort(cmp)) {
      const group = groups.get(id) ?? [];
      const engine = engines.get(id);

      if (engine === undefined) {
        const first = group[0]?.pkg.id ?? id;

        return yield* new EngineNotRegistered({
          rule: first,
          engine: id,
          message: `rule ${first}: no engine named ${id} is registered`,
          fix: `Register an engine with id ${id}, or change engine in the rule.yaml of ${first}.`,
        });
      }

      const run = yield* runGroup(engine, group, sortedFiles, { root: options.root, paths });
      found.push(...run.violations);
      covered.push(...run.covered);
    }

    return {
      violations: found.sort(compareViolations),
      covered: covered.sort((a, b) => cmp(a.rule, b.rule)),
      rules: [...new Set(rules.map((r) => r.pkg.id))].sort(cmp),
    };
  });
