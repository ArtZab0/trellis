import type { Baseline, RulePackage } from "@trellis/schema";
import { Effect, FileSystem, Option } from "effect";
import * as fc from "fast-check";
import { describe, it } from "vitest";
import {
  applyBaselines,
  type LoadedRule,
  type LocatedViolation,
  locate,
  rebaseline,
} from "../src/index.js";
import { memFs } from "./mem-fs.js";

const ROOT = "/proj";
const RULE = "no-bad";
const FILES = ["a.ts", "b.ts"] as const;

/** Violating lines (with whitespace variants of the same text) and clean ones. */
const POOL = ["BAD one", "  BAD   one ", "BAD two", "BAD three", "ok", "also ok"] as const;

type Repo = Readonly<Record<string, ReadonlyArray<string>>>;

type Commit =
  | { readonly op: "add"; readonly file: number; readonly at: number; readonly line: number }
  | { readonly op: "remove"; readonly file: number; readonly at: number }
  | { readonly op: "move"; readonly file: number; readonly from: number; readonly to: number }
  | { readonly op: "duplicate"; readonly file: number; readonly at: number }
  | { readonly op: "delete"; readonly file: number };

const idx = fc.nat({ max: 20 });
const file = fc.nat({ max: FILES.length - 1 });

const commit: fc.Arbitrary<Commit> = fc.oneof(
  fc.record({
    op: fc.constant("add" as const),
    file,
    at: idx,
    line: fc.nat({ max: POOL.length - 1 }),
  }),
  fc.record({ op: fc.constant("remove" as const), file, at: idx }),
  fc.record({ op: fc.constant("move" as const), file, from: idx, to: idx }),
  fc.record({ op: fc.constant("duplicate" as const), file, at: idx }),
  fc.record({ op: fc.constant("delete" as const), file }),
);

const edit = (lines: ReadonlyArray<string>, c: Commit): ReadonlyArray<string> => {
  const next = [...lines];
  const at = (i: number) => (next.length === 0 ? 0 : i % next.length);

  switch (c.op) {
    case "add":
      next.splice(next.length === 0 ? 0 : c.at % (next.length + 1), 0, POOL[c.line] ?? "ok");

      return next;
    case "remove":
      if (next.length > 0) next.splice(at(c.at), 1);

      return next;
    case "move": {
      const [taken] = next.splice(at(c.from), 1);

      if (taken !== undefined) next.splice(c.to % (next.length + 1), 0, taken);

      return next;
    }

    case "delete":
      return [];
    case "duplicate":
      if (next.length > 0) next.splice(at(c.at), 0, next[at(c.at)] ?? "");

      return next;
  }
};

const apply = (repo: Repo, c: Commit): Repo => {
  const name = FILES[c.file] ?? "a.ts";

  if (c.op === "delete") {
    return Object.fromEntries(Object.entries(repo).filter(([f]) => f !== name));
  }

  if (repo[name] === undefined && c.op !== "add") return repo;

  return { ...repo, [name]: edit(repo[name] ?? [], c) };
};

const rule = (baseline: Baseline): LoadedRule => {
  const pkg: RulePackage = {
    version: 1,
    id: RULE,
    kind: "api-ban",
    engine: "trellis",
    scope: { include: ["**/*.ts"] },
    tier: 1,
    message: "message.md",
    fixtures: { bad: "fixtures/bad", good: "fixtures/good" },
  };

  return {
    dir: `${ROOT}/${RULE}`,
    pkg,
    message: { headline: "Headline.", fix: "do the fix.", body: "" },
    configText: Option.none(),
    baseline: Option.some(baseline),
    fixtures: { bad: [], good: [] },
  };
};

type Covered = ReadonlyArray<{ rule: string; files: ReadonlyArray<string> }>;

/** Runs the rule over `cover` only: violations come from those files, which are the covered set. */
const locateRepo = (
  repo: Repo,
  cover: ReadonlyArray<string> = FILES,
): { located: ReadonlyArray<LocatedViolation>; covered: Covered } => {
  const report = {
    rules: [RULE],
    covered: [{ rule: RULE, files: [...cover].sort() }],
    violations: Object.entries(repo)
      .filter(([f]) => cover.includes(f))
      .flatMap(([f, lines]) =>
        lines.flatMap((line, i) =>
          line.includes("BAD") ? [{ rule: RULE, file: f, line: i + 1, col: 1, message: "m" }] : [],
        ),
      ),
  };

  const files = new Map(
    Object.entries(repo).map(([f, lines]) => [`${ROOT}/${f}`, lines.join("\n")]),
  );

  const located = Effect.runSync(
    locate(report, ROOT).pipe(Effect.provideService(FileSystem.FileSystem, memFs(files))),
  );

  return { located, covered: report.covered };
};

const toBaseline = (located: ReadonlyArray<LocatedViolation>): Baseline => ({
  version: 1,
  rule: RULE,
  count: located.length,
  locations: located.map((l) => ({ file: l.violation.file, hash: l.hash })),
});

const lines = fc.array(fc.nat({ max: POOL.length - 1 }), { maxLength: 8 });

const initial = fc.tuple(lines, lines).map(
  ([a, b]): Repo => ({
    "a.ts": a.map((i) => POOL[i] ?? "ok"),
    "b.ts": b.map((i) => POOL[i] ?? "ok"),
  }),
);

/** One step: a commit, and the non-empty subset of files the run covers. */
const step = fc.record({ commit, cover: fc.subarray([...FILES], { minLength: 1 }) });

/**
 * RULES-04. Replays a commit sequence against a baseline, each run covering a random subset of
 * files. A commit that adds a violation in a covered file fails and is dropped (it would not
 * merge); a passing run never counts above the baseline's count, and a rebaseline (taken or not)
 * never grows it, never adds a hash and never touches entries in uncovered files.
 */
const replay = (
  start: Repo,
  steps: ReadonlyArray<{ commit: Commit; cover: ReadonlyArray<string> }>,
  rebase: ReadonlyArray<boolean>,
) => {
  let repo = start;
  let baseline = toBaseline(locateRepo(repo).located);
  steps.forEach(({ commit: c, cover }, n) => {
    const state = `step ${String(n)} ${JSON.stringify(c)} cover=${cover.join(",")}\nrepo=${JSON.stringify(repo)}\nbaseline=${JSON.stringify(baseline)}`;
    const candidate = apply(repo, c);
    const present = new Set(Object.keys(candidate));
    const live = cover.filter((f) => present.has(f));
    const { located, covered } = locateRepo(candidate, live);
    const [result] = applyBaselines(located, [rule(baseline)], covered, present);

    const shrunk = Effect.runSync(
      Effect.result(rebaseline(located, [rule(baseline)], covered, present)),
    );

    if (result?.verdict !== "pass") {
      if (shrunk._tag !== "Failure") throw new Error(`rebaseline must refuse to grow\n${state}`);

      return;
    }

    if (result.count > baseline.count) throw new Error(`passing run exceeds baseline\n${state}`);

    if (shrunk._tag !== "Success") throw new Error(`rebaseline must succeed on pass\n${state}`);
    const [next] = shrunk.success;

    if (next === undefined || next.count > baseline.count) throw new Error(`grew\n${state}`);
    const known = new Set(baseline.locations.map((l) => l.hash));

    if (!next.locations.every((l) => known.has(l.hash))) throw new Error(`hash added\n${state}`);

    if (next.count !== next.locations.length) throw new Error(`count out of step\n${state}`);

    if (next.locations.some((l) => !present.has(l.file))) {
      throw new Error(`entries of deleted files kept\n${state}`);
    }

    const untouched = (l: { file: string }) => present.has(l.file) && !live.includes(l.file);
    const before = JSON.stringify(baseline.locations.filter(untouched));

    if (before !== JSON.stringify(next.locations.filter(untouched))) {
      throw new Error(`uncovered entries changed\n${state}`);
    }

    repo = candidate;

    if (rebase[n % Math.max(rebase.length, 1)] === true) baseline = next;
  });
};

describe("RULES-04: a passing run never exceeds the baseline, rebaseline never grows it", () => {
  it("holds over generated commit sequences with partial coverage", () => {
    fc.assert(
      fc.property(
        initial,
        fc.array(step, { maxLength: 25 }),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 25 }),
        replay,
      ),
      { numRuns: 300 },
    );
  });
});
