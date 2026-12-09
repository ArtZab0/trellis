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
  | { readonly op: "duplicate"; readonly file: number; readonly at: number };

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
    case "duplicate":
      if (next.length > 0) next.splice(at(c.at), 0, next[at(c.at)] ?? "");
      return next;
  }
};

const apply = (repo: Repo, c: Commit): Repo => {
  const name = FILES[c.file] ?? "a.ts";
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
    configText: Option.none(),
    baseline: Option.some(baseline),
    fixtures: { bad: [], good: [] },
  };
};

const locateRepo = (repo: Repo): ReadonlyArray<LocatedViolation> => {
  const report = {
    rules: [RULE],
    violations: Object.entries(repo).flatMap(([f, lines]) =>
      lines.flatMap((line, i) =>
        line.includes("BAD") ? [{ rule: RULE, file: f, line: i + 1, col: 1, message: "m" }] : [],
      ),
    ),
  };
  const files = new Map(
    Object.entries(repo).map(([f, lines]) => [`${ROOT}/${f}`, lines.join("\n")]),
  );
  return Effect.runSync(
    locate(report, ROOT).pipe(Effect.provideService(FileSystem.FileSystem, memFs(files))),
  );
};

const toBaseline = (located: ReadonlyArray<LocatedViolation>): Baseline => ({
  version: 1,
  rule: RULE,
  count: located.length,
  locations: located.map((l) => ({ file: l.violation.file, hash: l.hash })),
});

const initial = fc
  .array(fc.nat({ max: POOL.length - 1 }), { maxLength: 8 })
  .map((ids): Repo => ({ "a.ts": ids.map((i) => POOL[i] ?? "ok"), "b.ts": [] }));

/**
 * RULES-04. Replays a commit sequence against a baseline. A commit that adds a violation fails
 * and is dropped (it would not merge); a passing commit never raises the count above the
 * baseline's, and a rebaseline (taken or not) never grows it.
 */
const replay = (start: Repo, commits: ReadonlyArray<Commit>, rebase: ReadonlyArray<boolean>) => {
  let repo = start;
  let baseline = toBaseline(locateRepo(repo));
  commits.forEach((c, step) => {
    const candidate = apply(repo, c);
    const located = locateRepo(candidate);
    const [result] = applyBaselines(located, [rule(baseline)]);
    const shrunk = Effect.runSync(Effect.result(rebaseline(located, [rule(baseline)])));
    if (result?.verdict !== "pass") {
      if (shrunk._tag !== "Failure") throw new Error("rebaseline must refuse to grow");
      return;
    }
    if (result.count > baseline.count) throw new Error("passing run exceeds the baseline");
    if (shrunk._tag !== "Success") throw new Error("rebaseline must succeed on a passing run");
    const [next] = shrunk.success;
    if (next === undefined || next.count > baseline.count) throw new Error("baseline grew");
    const known = new Set(baseline.locations.map((l) => l.hash));
    if (!next.locations.every((l) => known.has(l.hash))) throw new Error("hash was added");
    if (next.count !== next.locations.length) throw new Error("count out of step");
    repo = candidate;
    if (rebase[step % Math.max(rebase.length, 1)] === true) baseline = next;
  });
};

describe("RULES-04: a passing run never exceeds the baseline, rebaseline never grows it", () => {
  it("holds over generated commit sequences", () => {
    fc.assert(
      fc.property(
        initial,
        fc.array(commit, { maxLength: 25 }),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 25 }),
        replay,
      ),
      { numRuns: 300 },
    );
  });
});
