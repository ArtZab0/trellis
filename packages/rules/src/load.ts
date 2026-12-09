import type { RulePackage } from "@trellis/schema";
import { loadContract, ruleContract } from "@trellis/core";
import { Effect, FileSystem, Option, Result } from "effect";
import { checkBaseline } from "./baseline-load.js";
import { isLocked, lockViolation } from "./locks.js";
import { parseMessage } from "./message.js";
import {
  Engines,
  type LoadedRule,
  RuleLoadError,
  type RuleLoadReason,
  type RulePackageError,
} from "./types.js";

type Fs = FileSystem.FileSystem;

const base = (dir: string): string => dir.replace(/\/+$/, "").split("/").pop() ?? dir;

const fail = (reason: RuleLoadReason, rule: string, path: string, fix: string, message: string) =>
  new RuleLoadError({ reason, rule, path, fix, message });

const unreadable = (id: string, path: string, cause: string) =>
  fail(
    "unreadable-fixtures",
    id,
    path,
    `Make ${path} readable (permissions, broken symlink, disk error), then run again.`,
    `rule ${id}: cannot read fixtures at ${path}: ${cause}`,
  );

/**
 * Files under `dir` (recursive), relative to `dir`, sorted. Each entry is classified with `stat`:
 * files are kept, directories are walked, anything else is ignored. A read or stat failure is an
 * `unreadable-fixtures` error, never a silent skip.
 */
const listFiles = (
  dir: string,
  id: string,
  rel = "",
): Effect.Effect<ReadonlyArray<string>, RuleLoadError, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const here = rel === "" ? dir : `${dir}/${rel}`;
    const names = yield* fs
      .readDirectory(here)
      .pipe(Effect.catch((e) => unreadable(id, here, e.message)));
    const nested = yield* Effect.forEach([...names].sort(), (name) =>
      Effect.gen(function* () {
        const entryRel = rel === "" ? name : `${rel}/${name}`;
        const info = yield* fs
          .stat(`${dir}/${entryRel}`)
          .pipe(Effect.catch((e) => unreadable(id, `${dir}/${entryRel}`, e.message)));
        if (info.type === "File") return [entryRel];
        if (info.type === "Directory") return yield* listFiles(dir, id, entryRel);
        return [];
      }),
    );
    return nested.flat().sort();
  });

const fixtureFiles = (
  dir: string,
  id: string,
  label: "bad" | "good",
  rel: string,
): Effect.Effect<ReadonlyArray<string>, RuleLoadError, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = `${dir}/${rel}`;
    const present = yield* fs
      .exists(path)
      .pipe(Effect.catch((e) => unreadable(id, path, e.message)));
    if (!present) {
      return yield* fail(
        "missing-fixtures",
        id,
        path,
        `Create ${path} and add at least one fixture file under it.`,
        `rule ${id}: the ${label} fixtures directory ${path} does not exist`,
      );
    }
    const files = yield* listFiles(path, id);
    if (files.length === 0) {
      return yield* fail(
        "empty-fixtures",
        id,
        path,
        `Add at least one fixture file under ${path}.`,
        `rule ${id}: the ${label} fixtures directory ${path} has no files`,
      );
    }
    return files.map((file) => `${rel.replace(/\/+$/, "")}/${file}`);
  });

const invalidConfig = (id: string, path: string, problem: string, fix: string) =>
  fail("invalid-config", id, path, fix, `rule ${id}: config ${path} ${problem}`);

/**
 * When the manifest sets `config`, the file must exist, be readable and pass its engine's
 * `decodeConfig`. A rule whose engine is not registered is not decoded here; `testRule` and
 * `runRules` report that as `EngineNotRegistered`.
 */
const checkConfig = (
  dir: string,
  pkg: RulePackage,
): Effect.Effect<Option.Option<string>, RuleLoadError, Fs | Engines> =>
  Effect.gen(function* () {
    if (pkg.config === undefined) return Option.none();
    const fs = yield* FileSystem.FileSystem;
    const path = `${dir}/${pkg.config}`;
    const create = `Create ${path}, or point config at an existing file.`;
    const present = yield* fs.exists(path).pipe(Effect.orElseSucceed(() => false));
    if (!present) return yield* invalidConfig(pkg.id, path, "does not exist", create);
    const text = yield* fs
      .readFileString(path)
      .pipe(
        Effect.catch((e) =>
          invalidConfig(pkg.id, path, `cannot be read: ${e.message}`, `Make ${path} readable.`),
        ),
      );
    const engine = (yield* Engines).get(pkg.engine);
    if (engine === undefined) return Option.some(text);
    yield* engine
      .decodeConfig(text)
      .pipe(
        Effect.catch((e) =>
          invalidConfig(
            pkg.id,
            path,
            `is invalid for engine ${pkg.engine}: ${e.message}`,
            `Edit ${path} so the ${pkg.engine} engine accepts it.`,
          ),
        ),
      );
    return Option.some(text);
  });

/**
 * Loads `<dir>/rule.yaml` and its fixtures. The directory name must equal the rule `id`, the
 * `message` file must exist and parse (`missing-fix` without a headline and a `Fix:` paragraph), and both `fixtures.bad` and `fixtures.good` must hold files.
 * If `config` is set, that file must exist and decode through the engine's `decodeConfig`
 * (`invalid-config`). If `baseline` is set, that file must load and pass `checkBaseline`
 * (`invalid-baseline`). Fixture paths are relative to `dir`, sorted.
 */
export const loadRulePackage = (
  dir: string,
): Effect.Effect<LoadedRule, RulePackageError, Fs | Engines> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pkg = yield* loadContract(ruleContract, `${dir}/rule.yaml`);
    const name = base(dir);
    if (pkg.id !== name) {
      return yield* fail(
        "id-mismatch",
        pkg.id,
        dir,
        `Rename the directory to ${pkg.id} or change id in ${dir}/rule.yaml to ${name}.`,
        `rule ${pkg.id}: directory name ${name} does not match the id`,
      );
    }
    const messagePath = `${dir}/${pkg.message}`;
    const hasMessage = yield* fs.exists(messagePath).pipe(Effect.orElseSucceed(() => false));
    if (!hasMessage) {
      return yield* fail(
        "missing-message",
        pkg.id,
        messagePath,
        `Create ${messagePath}, or point message at an existing file.`,
        `rule ${pkg.id}: message file ${messagePath} does not exist`,
      );
    }
    const text = yield* fs
      .readFileString(messagePath)
      .pipe(
        Effect.catch((e) =>
          fail(
            "missing-message",
            pkg.id,
            messagePath,
            `Make ${messagePath} readable.`,
            `rule ${pkg.id}: cannot read message file ${messagePath}: ${e.message}`,
          ),
        ),
      );
    const parsed = parseMessage(text);
    if (Result.isFailure(parsed)) {
      return yield* fail(
        "missing-fix",
        pkg.id,
        messagePath,
        `Start ${messagePath} with a one-paragraph headline, then one paragraph that starts with "Fix:" and gives the root-cause fix.`,
        `rule ${pkg.id}: message file ${messagePath} is unusable: ${parsed.failure.problem}`,
      );
    }
    const configText = yield* checkConfig(dir, pkg);
    const weakened = lockViolation(pkg, dir, Option.getOrUndefined(configText));
    if (weakened !== undefined) return yield* weakened;
    const baseline = yield* checkBaseline(dir, pkg);
    const bad = yield* fixtureFiles(dir, pkg.id, "bad", pkg.fixtures.bad);
    const good = yield* fixtureFiles(dir, pkg.id, "good", pkg.fixtures.good);
    return { dir, pkg, message: parsed.success, configText, baseline, fixtures: { bad, good } };
  });

/** Subdirectories of `root` that hold a `rule.yaml`, sorted. A missing `root` counts as empty. */
const ruleDirs = (root: string): Effect.Effect<ReadonlyArray<string>, never, Fs> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const present = yield* fs.exists(root).pipe(Effect.orElseSucceed(() => false));
    if (!present) return [];
    const names = yield* fs
      .readDirectory(root)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const dirs = yield* Effect.forEach([...names].sort(), (name) =>
      fs.exists(`${root}/${name}/rule.yaml`).pipe(
        Effect.orElseSucceed(() => false),
        Effect.map((has) => (has ? [`${root}/${name}`] : [])),
      ),
    );
    return dirs.flat();
  });

/** The outcome of loading many rule packages: every one that loaded, every error found. */
export interface LoadedRules {
  readonly rules: ReadonlyArray<LoadedRule>;
  readonly errors: ReadonlyArray<RulePackageError>;
}

/** Every copy of a repeated id is dropped; each extra copy is an error naming both paths. */
const duplicates = (loaded: ReadonlyArray<LoadedRule>) => {
  const first = new Map<string, LoadedRule>();
  const errors: Array<RuleLoadError> = [];
  for (const r of loaded) {
    const prior = first.get(r.pkg.id);
    if (prior === undefined) {
      first.set(r.pkg.id, r);
      continue;
    }
    const lock = isLocked(r.pkg.id);
    errors.push(
      fail(
        lock ? "locked-rule" : "duplicate-id",
        r.pkg.id,
        r.dir,
        `Keep one package for ${r.pkg.id}: remove ${r.dir} or ${prior.dir}.`,
        `rule ${r.pkg.id}: defined twice, in ${prior.dir} and ${r.dir}${lock ? " (locked rules cannot be redefined)" : ""}`,
      ),
    );
  }
  return { ids: new Set(errors.map((e) => e.rule)), errors };
};

/** Loads every `<dirs[i]>/<id>/rule.yaml`. Errors are collected, not first-fail. */
export const loadRules = (
  dirs: ReadonlyArray<string>,
): Effect.Effect<LoadedRules, never, Fs | Engines> =>
  Effect.gen(function* () {
    const found = yield* Effect.forEach(dirs, ruleDirs);
    const results = yield* Effect.forEach(found.flat(), (dir) =>
      Effect.result(loadRulePackage(dir)),
    );
    const loaded = results.flatMap((r) => (Result.isSuccess(r) ? [r.success] : []));
    const dupes = duplicates(loaded);
    return {
      rules: loaded.filter((r) => !dupes.ids.has(r.pkg.id)),
      errors: [
        ...results.flatMap((r) => (Result.isFailure(r) ? [r.failure] : [])),
        ...dupes.errors,
      ],
    };
  });
