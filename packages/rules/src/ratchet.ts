import type { Baseline } from "@trellis/schema";
import { sha256 } from "@trellis/schema";
import { Data, Effect, FileSystem, Option } from "effect";
import type { RuleReport } from "./run-rules.js";
import type { LoadedRule, Violation } from "./types.js";

/** A violation with its content hash (`sha256:<hex>`). */
export interface LocatedViolation {
  readonly violation: Violation;
  readonly hash: string;
}

/** One rule's outcome against its baseline. `fail` means at least one new violation. */
export interface RatchetResult {
  readonly rule: string;
  readonly baselineCount: number;
  readonly count: number;
  readonly newViolations: ReadonlyArray<Violation>;
  /** Baseline hashes no longer present, sorted. */
  readonly fixed: ReadonlyArray<string>;
  readonly verdict: "pass" | "fail";
}

/** A source file named by a violation could not be read. */
export class SourceUnreadable extends Data.TaggedError("SourceUnreadable")<{
  readonly file: string;
  readonly message: string;
  readonly fix: string;
}> {}

/** A rebaseline would add violations to a baseline, which only a human may do. */
export class BaselineWouldGrow extends Data.TaggedError("BaselineWouldGrow")<{
  readonly violations: ReadonlyArray<Violation>;
  readonly message: string;
  readonly fix: string;
}> {}

const cmp = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0);

/** Collapses every whitespace run to one space and trims both ends. */
export const normalizeLine = (line: string): string => line.replace(/\s+/gu, " ").trim();

/**
 * The content hash of one violation: sha256 over the rule id, the root-relative posix file, the
 * violating line (whitespace-normalized) and the occurrence index of that line among identical
 * violating lines of the rule in the file. Returns `sha256:<hex>`.
 */
export const hashLocation = (input: {
  readonly rule: string;
  readonly file: string;
  readonly lineText: string;
  readonly occurrence: number;
}): string =>
  sha256(JSON.stringify([input.rule, input.file, normalizeLine(input.lineText), input.occurrence]));

const compareViolations = (a: Violation, b: Violation): number =>
  cmp(a.file, b.file) || cmp(a.line, b.line) || cmp(a.col, b.col) || cmp(a.rule, b.rule);

const readLines = (
  root: string,
  file: string,
): Effect.Effect<ReadonlyArray<string>, SourceUnreadable, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = `${root}/${file}`;
    const text = yield* fs.readFileString(path).pipe(
      Effect.mapError(
        (e) =>
          new SourceUnreadable({
            file: path,
            message: `cannot read ${path} to hash its violations: ${e.message}`,
            fix: `Make ${path} readable, then run again.`,
          }),
      ),
    );
    return text.split(/\r\n|\n|\r/u);
  });

/**
 * Hashes every violation of `report`. Each file is read once (under `root`); the occurrence index
 * counts, per rule and file, the earlier violations (in line, column order) whose normalized line
 * is the same. A line number past the end of the file hashes as the empty line.
 * The result is sorted by file, line, column and rule.
 */
export const locate = (
  report: RuleReport,
  root: string,
): Effect.Effect<ReadonlyArray<LocatedViolation>, SourceUnreadable, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const sorted = [...report.violations].sort(compareViolations);
    const files = [...new Set(sorted.map((v) => v.file))];
    const entries = yield* Effect.forEach(files, (file) =>
      readLines(root, file).pipe(Effect.map((lines) => [file, lines] as const)),
    );
    const lines = new Map(entries);
    const seen = new Map<string, number>();
    return sorted.map((violation) => {
      const lineText = normalizeLine(lines.get(violation.file)?.[violation.line - 1] ?? "");
      const key = JSON.stringify([violation.rule, violation.file, lineText]);
      const occurrence = seen.get(key) ?? 0;
      seen.set(key, occurrence + 1);
      const { rule, file } = violation;
      return { violation, hash: hashLocation({ rule, file, lineText, occurrence }) };
    });
  });

const baselineOf = (rule: LoadedRule): Option.Option<Baseline> => rule.baseline;

const sortedRules = (rules: ReadonlyArray<LoadedRule>): ReadonlyArray<LoadedRule> =>
  [...rules].sort((a, b) => cmp(a.pkg.id, b.pkg.id));

const baselineHashes = (rule: LoadedRule): ReadonlySet<string> =>
  new Set(
    Option.match(baselineOf(rule), {
      onNone: () => [],
      onSome: (b) => b.locations.map((l) => l.hash),
    }),
  );

/**
 * Compares located violations with each rule's baseline (a rule without one has an empty
 * baseline). A violation whose hash is not in the baseline is new; the rule fails if any is.
 * Results are sorted by rule id.
 */
export const applyBaselines = (
  located: ReadonlyArray<LocatedViolation>,
  rules: ReadonlyArray<LoadedRule>,
): ReadonlyArray<RatchetResult> =>
  sortedRules(rules).map((rule) => {
    const known = baselineHashes(rule);
    const mine = located.filter((l) => l.violation.rule === rule.pkg.id);
    const present = new Set(mine.map((l) => l.hash));
    const newViolations = mine.filter((l) => !known.has(l.hash)).map((l) => l.violation);
    return {
      rule: rule.pkg.id,
      baselineCount: known.size,
      count: mine.length,
      newViolations,
      fixed: [...known].filter((h) => !present.has(h)).sort(cmp),
      verdict: newViolations.length === 0 ? "pass" : "fail",
    };
  });

/**
 * The shrunk baseline of every rule that has one: fixed hashes removed, order kept, `count`
 * lowered to match. Never adds a hash: if any rule has a new violation the result is
 * `BaselineWouldGrow` naming them. Callers write only baselines that differ from the loaded ones.
 */
export const rebaseline = (
  located: ReadonlyArray<LocatedViolation>,
  rules: ReadonlyArray<LoadedRule>,
): Effect.Effect<ReadonlyArray<Baseline>, BaselineWouldGrow> => {
  const grown = applyBaselines(located, rules).flatMap((r) => r.newViolations);
  if (grown.length > 0) {
    const names = grown
      .map((v) => `${v.file}:${String(v.line)}:${String(v.col)} (${v.rule})`)
      .join(", ");
    return Effect.fail(
      new BaselineWouldGrow({
        violations: grown,
        message: `rebaseline would add ${String(grown.length)} violation(s) to a baseline: ${names}`,
        fix: "Fix the new violations. Growing a baseline means editing baseline.json by hand (tier 3).",
      }),
    );
  }
  const now = new Set(located.map((l) => l.hash));
  return Effect.succeed(
    sortedRules(rules).flatMap((rule) =>
      Option.match(baselineOf(rule), {
        onNone: () => [],
        onSome: (b) => {
          const locations = b.locations.filter((l) => now.has(l.hash));
          return [{ ...b, count: locations.length, locations }];
        },
      }),
    ),
  );
};
