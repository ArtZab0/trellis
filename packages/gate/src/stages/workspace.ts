import { Effect, FileSystem, Option, Result, Schema } from "effect";
import type { Finding } from "@trellis/schema";
import { minimatch } from "minimatch";
import { cmp } from "./findings.js";

const decodeScripts = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)) }),
  ),
);

/** One workspace package: its directory relative to the repo root and its package scripts. */
export interface WorkspacePackage {
  readonly dir: string;
  readonly scripts: Readonly<Record<string, string>>;
}

/** The packages of a workspace and what could not be read (each problem fails the stage that asks). */
export interface Workspace {
  readonly packages: ReadonlyArray<WorkspacePackage>;
  readonly problems: ReadonlyArray<Finding>;
}

/** `pnpm-workspace.yaml` patterns, and what in the file could not be understood. */
export interface WorkspacePatterns {
  readonly patterns: ReadonlyArray<string>;
  readonly errors: ReadonlyArray<string>;
}

const item = /^\s+-\s+(?:"([^"]*)"|'([^']*)'|([^\s#"']+))\s*(?:#.*)?$/;

const ignorable = (line: string): boolean => line.trim() === "" || /^\s*#/.test(line);

const patternOf = (line: string): string | undefined => {
  const match = item.exec(line);

  return match?.[1] ?? match?.[2] ?? match?.[3];
};

const bodyOf = (lines: ReadonlyArray<string>): ReadonlyArray<string> => {
  const end = lines.findIndex((line) => !ignorable(line) && !/^\s/.test(line));

  return (end === -1 ? lines : lines.slice(0, end)).filter((line) => !ignorable(line));
};

/** The entries of the `packages:` list of a `pnpm-workspace.yaml`. Other keys are ignored. */
export const parseWorkspaceYaml = (yaml: string): WorkspacePatterns => {
  const lines = yaml.split("\n").map((line) => line.replace(/\r$/, ""));
  const start = lines.findIndex((line) => /^packages:/.test(line));

  if (start === -1) return { patterns: [], errors: [] };

  if (!/^packages:\s*(?:#.*)?$/.test(lines[start] ?? "")) {
    return { patterns: [], errors: ["`packages:` must be a block list, one `- pattern` per line"] };
  }

  const body = bodyOf(lines.slice(start + 1));

  return {
    patterns: body.flatMap((line) => patternOf(line) ?? []),
    errors: body.flatMap((line) =>
      patternOf(line) === undefined ? [`cannot read the line "${line.trim()}"`] : [],
    ),
  };
};

const globChars = /[*?[\]{}!()]/;

type Expansion =
  | { readonly kind: "exact"; readonly base: string }
  | { readonly kind: "children"; readonly base: string }
  | { readonly kind: "tree"; readonly base: string };

/** The supported include forms: `dir`, `dir/*` and `dir/**`. Anything else is undefined. */
export const expansionOf = (pattern: string): Expansion | undefined => {
  const clean = pattern.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
  const tree = /^(.+)\/\*\*$/.exec(clean)?.[1];
  const children = /^(.+)\/\*$/.exec(clean)?.[1];
  const base = tree ?? children ?? clean;

  if (base === "" || globChars.test(base)) return undefined;

  return tree === undefined
    ? { kind: children === undefined ? "exact" : "children", base }
    : { kind: "tree", base };
};

const skippedDirs: ReadonlySet<string> = new Set(["node_modules", "bower_components"]);

const problem = (file: string, message: string): Finding => ({
  message,
  file,
  rule: "workspace-error",
});

const reasonOf = (error: { readonly reason: { readonly _tag: string } }): string =>
  error.reason._tag;

const isNotFound = (error: { readonly reason: { readonly _tag: string } }): boolean =>
  reasonOf(error) === "NotFound";

const join = (dir: string, name: string): string => (dir === "." ? name : `${dir}/${name}`);

type Fs = FileSystem.FileSystem;

interface Listing {
  readonly names: ReadonlyArray<string>;
  readonly problems: ReadonlyArray<Finding>;
}

const listDir = (root: string, dir: string): Effect.Effect<Listing, never, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.readDirectory(`${root}/${dir}`).pipe(
      Effect.map((names): Listing => ({ names, problems: [] })),
      Effect.catch((error) =>
        Effect.succeed<Listing>({
          names: [],
          problems: isNotFound(error)
            ? []
            : [problem(dir, `cannot list ${dir}: ${reasonOf(error)}`)],
        }),
      ),
    );
  });

const treeOf = (root: string, dir: string): Effect.Effect<Listing, never, Fs> =>
  Effect.gen(function* () {
    const here = yield* listDir(root, dir);
    const kids = here.names.filter((name) => !skippedDirs.has(name)).sort(cmp);

    const below = yield* Effect.forEach(kids, (name) => treeOf(root, join(dir, name)));

    return {
      names: [dir, ...below.flatMap((one) => one.names)],
      problems: [...here.problems, ...below.flatMap((one) => one.problems)],
    };
  });

const candidates = (root: string, how: Expansion): Effect.Effect<Listing, never, Fs> => {
  if (how.kind === "exact") return Effect.succeed({ names: [how.base], problems: [] });

  if (how.kind === "tree") return treeOf(root, how.base);

  return Effect.map(listDir(root, how.base), (found) => ({
    names: found.names
      .filter((name) => !skippedDirs.has(name))
      .sort(cmp)
      .map((name) => join(how.base, name)),
    problems: found.problems,
  }));
};

interface Found {
  readonly found: Option.Option<WorkspacePackage>;
  readonly problems: ReadonlyArray<Finding>;
}

const nothing = (...problems: ReadonlyArray<Finding>): Found => ({
  found: Option.none(),
  problems,
});

const packageAt = (root: string, dir: string): Effect.Effect<Found, never, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = join(dir, "package.json");
    const info = yield* Effect.result(fs.stat(dir === "." ? root : `${root}/${dir}`));

    if (Result.isFailure(info)) {
      return isNotFound(info.failure)
        ? nothing()
        : nothing(problem(dir, `cannot read ${dir}: ${reasonOf(info.failure)}`));
    }

    if (info.success.type !== "Directory") return nothing();

    return yield* fs.readFileString(`${root}/${file}`).pipe(
      Effect.map((text): Found => {
        const scripts = Option.map(decodeScripts(text), (one) => one.scripts ?? {});

        return Option.isNone(scripts)
          ? nothing(problem(file, `${file} is not JSON with string scripts`))
          : { found: Option.some({ dir, scripts: scripts.value }), problems: [] };
      }),
      Effect.catch((error) =>
        Effect.succeed(
          isNotFound(error)
            ? nothing()
            : nothing(problem(file, `cannot read ${file}: ${reasonOf(error)}`)),
        ),
      ),
    );
  });

const byDir = (a: WorkspacePackage, b: WorkspacePackage): number => cmp(a.dir, b.dir);

const expand = (root: string, patterns: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const includes = patterns.filter((pattern) => !pattern.startsWith("!"));

    const excludes = patterns.flatMap((pattern) =>
      pattern.startsWith("!") ? [pattern.slice(1)] : [],
    );

    const problems: Finding[] = [];
    const dirs = new Set<string>();

    for (const pattern of includes) {
      const how = expansionOf(pattern);

      if (how === undefined) {
        problems.push(
          problem(
            "pnpm-workspace.yaml",
            `unsupported pattern "${pattern}"; use dir, dir/* or dir/**`,
          ),
        );
      } else {
        const listed = yield* candidates(root, how);

        listed.names.forEach((name) => dirs.add(name));
        problems.push(...listed.problems);
      }
    }

    const kept = [...dirs].filter(
      (dir) =>
        !excludes.some((glob) => minimatch(dir, glob.replace(/^(?:\.\/)+/, ""), { dot: true })),
    );

    return { dirs: kept.sort(cmp), problems };
  });

const readPatterns = (
  root: string,
): Effect.Effect<WorkspacePatterns & { problems: ReadonlyArray<Finding> }, never, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = "pnpm-workspace.yaml";
    const text = yield* Effect.result(fs.readFileString(`${root}/${file}`));

    if (Result.isFailure(text)) {
      return {
        patterns: [],
        errors: [],
        problems: isNotFound(text.failure)
          ? []
          : [problem(file, `cannot read ${file}: ${reasonOf(text.failure)}`)],
      };
    }

    const parsed = parseWorkspaceYaml(text.success);

    return { ...parsed, problems: parsed.errors.map((message) => problem(file, message)) };
  });

/**
 * The packages of the pnpm workspace at `root`, sorted by directory, and every problem met on the
 * way. Patterns: `dir`, `dir/*`, `dir/**` and `!negation` (any glob). A root without
 * `pnpm-workspace.yaml` (or with no patterns) is one package, `.`. Nothing is dropped silently: an
 * unsupported pattern, an unlistable directory or an unreadable or invalid `package.json` is a
 * `workspace-error` finding.
 */
export const workspacePackages = (root: string): Effect.Effect<Workspace, never, Fs> =>
  Effect.gen(function* () {
    const yaml = yield* readPatterns(root);
    const planned = yield* expand(root, yaml.patterns);
    const dirs = yaml.patterns.every((pattern) => pattern.startsWith("!")) ? ["."] : planned.dirs;
    const read = yield* Effect.forEach(dirs, (dir) => packageAt(root, dir));

    return {
      packages: read.flatMap((one) => Option.toArray(one.found)).toSorted(byDir),
      problems: [...yaml.problems, ...planned.problems, ...read.flatMap((one) => one.problems)],
    };
  });
