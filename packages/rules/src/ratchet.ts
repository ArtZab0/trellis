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

/** A violation points at a line the file does not have, so its text cannot be hashed. */
export class LineOutOfRange extends Data.TaggedError("LineOutOfRange")<{
  readonly file: string;
  readonly line: number;
  readonly lines: number;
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
 * is the same. Lines end with `\n`, `\r\n` or `\r`, so CRLF and LF files hash alike. A line
 * number past the end of the file is `LineOutOfRange`. The result is sorted by file, line, column
 * and rule.
 */
export const locate = (
  report: RuleReport,
  root: string,
): Effect.Effect<
  ReadonlyArray<LocatedViolation>,
  SourceUnreadable | LineOutOfRange,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const sorted = [...report.violations].sort(compareViolations);
    const files = [...new Set(sorted.map((v) => v.file))];
    const entries = yield* Effect.forEach(files, (file) =>
      readLines(root, file).pipe(Effect.map((lines) => [file, lines] as const)),
    );
    const lines = new Map(entries);
    const seen = new Map<string, number>();
    const located: LocatedViolation[] = [];
    for (const violation of sorted) {
      const all = lines.get(violation.file) ?? [];
      const raw = all[violation.line - 1];
      if (raw === undefined) {
        return yield* new LineOutOfRange({
          file: violation.file,
          line: violation.line,
          lines: all.length,
          message: `${violation.file}:${String(violation.line)} is past the end of the file (${String(all.length)} lines), so rule ${violation.rule} cannot be hashed there`,
          fix: "Run the rules on the current file contents (the report is stale or the file changed).",
        });
      }
      const lineText = normalizeLine(raw);
      const key = JSON.stringify([violation.rule, violation.file, lineText]);
      const occurrence = seen.get(key) ?? 0;
      seen.set(key, occurrence + 1);
      const { rule, file } = violation;
      located.push({ violation, hash: hashLocation({ rule, file, lineText, occurrence }) });
    }
    return located;
  });

type Covered = RuleReport["covered"];

const sortedRules = (rules: ReadonlyArray<LoadedRule>): ReadonlyArray<LoadedRule> =>
  [...rules].sort((a, b) => cmp(a.pkg.id, b.pkg.id));

const entriesOf = (rule: LoadedRule): ReadonlyArray<{ file: string; hash: string }> =>
  Option.match(rule.baseline, { onNone: () => [], onSome: (b) => b.locations });

/** The files the run covered for `rule`; empty when the rule did not run. */
const coveredFiles = (covered: Covered, rule: string): ReadonlySet<string> =>
  new Set(covered.filter((c) => c.rule === rule).flatMap((c) => c.files));

/**
 * Compares located violations with each rule's baseline (a rule without one has an empty
 * baseline). A violation whose hash is not in the baseline is new; the rule fails if any is.
 * A baseline entry is `fixed` if its file is not in `present` (deleted or moved), or if its file
 * is in the rule's `covered` files (`report.covered`) and the hash is gone;
 * entries in present but uncovered files, and baselines of rules absent from `covered`, are kept, and still
 * count. So a pass means `count <= baselineCount`. Results are sorted by rule id.
 */
export const applyBaselines = (
  located: ReadonlyArray<LocatedViolation>,
  rules: ReadonlyArray<LoadedRule>,
  covered: Covered,
  present: ReadonlySet<string>,
): ReadonlyArray<RatchetResult> =>
  sortedRules(rules).map((rule) => {
    const entries = entriesOf(rule);
    const known = new Set(entries.map((e) => e.hash));
    const files = coveredFiles(covered, rule.pkg.id);
    const mine = located.filter((l) => l.violation.rule === rule.pkg.id);
    const here = new Set(mine.map((l) => l.hash));
    const kept = entries.filter((e) => present.has(e.file) && !files.has(e.file));
    const newViolations = mine.filter((l) => !known.has(l.hash)).map((l) => l.violation);
    return {
      rule: rule.pkg.id,
      baselineCount: entries.length,
      count: kept.length + mine.length,
      newViolations,
      fixed: entries
        .filter((e) => !present.has(e.file) || (files.has(e.file) && !here.has(e.hash)))
        .map((e) => e.hash)
        .sort(cmp),
      verdict: newViolations.length === 0 ? "pass" : "fail",
    };
  });

const wouldGrow = (grown: ReadonlyArray<Violation>) => {
  const names = grown
    .map((v) => `${v.file}:${String(v.line)}:${String(v.col)} (${v.rule})`)
    .join(", ");
  return new BaselineWouldGrow({
    violations: grown,
    message: `rebaseline would add ${String(grown.length)} violation(s) to a baseline: ${names}`,
    fix: "Fix the new violations. Growing a baseline means editing baseline.json by hand (tier 3).",
  });
};

/**
 * The shrunk baseline of every rule that has one: fixed locations (file not in `present`, or
 * covered file with the hash gone) removed, order kept, `count` lowered to match. Entries in uncovered files and baselines of rules
 * that did not run are returned unchanged. Never adds a hash: if any rule has a new violation the
 * result is `BaselineWouldGrow` naming them. Callers write only baselines that differ from the
 * loaded ones.
 */
export const rebaseline = (
  located: ReadonlyArray<LocatedViolation>,
  rules: ReadonlyArray<LoadedRule>,
  covered: Covered,
  present: ReadonlySet<string>,
): Effect.Effect<ReadonlyArray<Baseline>, BaselineWouldGrow> => {
  const grown = applyBaselines(located, rules, covered, present).flatMap((r) => r.newViolations);
  if (grown.length > 0) return Effect.fail(wouldGrow(grown));
  const now = new Set(located.map((l) => l.hash));
  return Effect.succeed(
    sortedRules(rules).flatMap((rule) => {
      if (Option.isNone(rule.baseline)) return [];
      const files = coveredFiles(covered, rule.pkg.id);
      const locations = rule.baseline.value.locations.filter(
        (l) => present.has(l.file) && (!files.has(l.file) || now.has(l.hash)),
      );
      return [{ ...rule.baseline.value, count: locations.length, locations }];
    }),
  );
};
