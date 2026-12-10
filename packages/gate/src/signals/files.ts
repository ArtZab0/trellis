import { Option, Predicate } from "effect";
import { at, baseName, baseOf, filesWhere, found, headOf, isTestFile, yamlOf } from "./text.js";
import type { Detector } from "./types.js";

const sections = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

const depNames = (text: string): ReadonlySet<string> =>
  new Set(
    sections.flatMap((section) => {
      return Option.match(at(yamlOf(text), [section]), {
        onNone: () => [],
        onSome: (value) => (Predicate.isObject(value) ? Object.keys(value) : []),
      });
    }),
  );

/** A package.json gained a dependency. */
export const dependencyAdd: Detector = (diff) =>
  found(
    2,
    "dependency-add",
    filesWhere(diff, (path) => baseName(path) === "package.json")
      .filter((file) => {
        const before = depNames(baseOf(file));

        return Array.from(depNames(headOf(file))).some((name) => !before.has(name));
      })
      .map((file) => file.path),
  );

const lockfiles = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock"];

/** A lockfile changed. */
export const lockfileChange: Detector = (diff) =>
  found(
    2,
    "lockfile-change",
    filesWhere(diff, (path) => lockfiles.includes(baseName(path))).map((file) => file.path),
  );

/** A new file under a `migrations/` directory. */
export const migrationAdd: Detector = (diff) =>
  found(
    2,
    "migration-add",
    diff
      .filter((file) => file.change === "added" && /(?:^|\/)migrations\//.test(file.path))
      .map((file) => file.path),
  );

const envUses = /process\.env\.([A-Z0-9_]+)/g;
const envKeys = /^([A-Z][A-Z0-9_]*)=/gm;

const envNames = (path: string, text: string): ReadonlySet<string> => {
  const pattern = baseName(path).startsWith(".env") ? envKeys : envUses;

  return new Set(Array.from(text.matchAll(pattern)).map((match) => match[1] ?? ""));
};

/** Code reads a new `process.env.X`, or an env example gained a key. */
export const envVarAdd: Detector = (diff) =>
  found(
    2,
    "env-var-add",
    diff
      .filter((file) => file.change !== "deleted" && !isTestFile(file.path))
      .filter((file) => {
        const before = envNames(file.path, baseOf(file));

        return Array.from(envNames(file.path, headOf(file))).some((name) => !before.has(name));
      })
      .map((file) => file.path),
  );
