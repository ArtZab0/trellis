import type { Baseline, RulePackage } from "@trellis/schema";
import { Effect, FileSystem, Option } from "effect";
import { describe, expect, it } from "vitest";
import {
  applyBaselines,
  type LoadedRule,
  type LocatedViolation,
  locate,
  rebaseline,
  hashLocation,
  type Violation,
} from "../src/index.js";
import { memFs } from "./mem-fs.js";

const ROOT = "/proj";
const RULE = "no-bad";

const rule = (baseline?: Baseline): LoadedRule => {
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
    dir: `${ROOT}/rules/${RULE}`,
    pkg,
    message: { headline: "Headline.", fix: "do the fix.", body: "" },
    configText: Option.none(),
    baseline: Option.fromNullishOr(baseline),
    fixtures: { bad: [], good: [] },
  };
};

type Repo = Record<string, string>;

/** The run covered both files of every repo below. */
const ALL = [{ rule: RULE, files: ["a.ts", "b.ts"] }];
const BOTH = new Set(["a.ts", "b.ts"]);

/** A violation on every line that contains `BAD`. */
const reportOf = (repo: Repo) => ({
  rules: [RULE],
  covered: ALL,
  violations: Object.entries(repo).flatMap(([file, text]) =>
    text
      .split("\n")
      .flatMap((line, i): Violation[] =>
        line.includes("BAD") ? [{ rule: RULE, file, line: i + 1, col: 1, message: "m" }] : [],
      ),
  ),
});

/** Violations come from the LF form of `repo`; the files on disk are `onDisk(text)`. */
const locateRepo = (repo: Repo, onDisk: (text: string) => string = (t) => t) =>
  Effect.runSync(
    locate(reportOf(repo), ROOT).pipe(
      Effect.provideService(
        FileSystem.FileSystem,
        memFs(new Map(Object.entries(repo).map(([f, t]) => [`${ROOT}/${f}`, onDisk(t)]))),
      ),
    ),
  );

const hashesOf = (located: ReadonlyArray<LocatedViolation>) => located.map((l) => l.hash);

const baselineFor = (located: ReadonlyArray<LocatedViolation>): Baseline => ({
  version: 1,
  rule: RULE,
  count: located.length,
  locations: located.map((l) => ({ file: l.violation.file, hash: l.hash })),
});

describe("hashLocation", () => {
  const base = { rule: RULE, file: "a.ts", lineText: "BAD x", occurrence: 0 };

  it("is sha256:<hex> and pure", () => {
    expect(hashLocation(base)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(hashLocation(base)).toBe(hashLocation({ ...base }));
  });

  it("ignores whitespace differences in the line", () => {
    expect(hashLocation({ ...base, lineText: "  BAD \t  x  " })).toBe(hashLocation(base));
  });

  it("changes with the rule, file, line text and occurrence", () => {
    const h = hashLocation(base);
    expect(hashLocation({ ...base, rule: "other" })).not.toBe(h);
    expect(hashLocation({ ...base, file: "b.ts" })).not.toBe(h);
    expect(hashLocation({ ...base, lineText: "BAD y" })).not.toBe(h);
    expect(hashLocation({ ...base, occurrence: 1 })).not.toBe(h);
  });
});

describe("locate", () => {
  it("survives moving lines and edits to other lines", () => {
    const before = locateRepo({ "a.ts": "ok\nBAD one\nBAD two\n" });
    const after = locateRepo({ "a.ts": "new line\nok edited\nBAD two\nx\nBAD one\n" });
    expect(hashesOf(after).sort()).toEqual(hashesOf(before).sort());
    expect(after.map((l) => l.violation.line)).not.toEqual(before.map((l) => l.violation.line));
  });

  it("survives whitespace-only changes to the violating line", () => {
    const before = locateRepo({ "a.ts": "BAD one\n" });
    const after = locateRepo({ "a.ts": "    BAD    one  \n" });
    expect(hashesOf(after)).toEqual(hashesOf(before));
  });

  it("changes when the violating line changes", () => {
    const before = locateRepo({ "a.ts": "BAD one\n" });
    const after = locateRepo({ "a.ts": "BAD two\n" });
    expect(hashesOf(after)).not.toEqual(hashesOf(before));
  });

  it("counts identical violating lines separately", () => {
    const two = locateRepo({ "a.ts": "BAD one\nBAD one\n" });
    expect(new Set(hashesOf(two)).size).toBe(2);
    const one = locateRepo({ "a.ts": "BAD one\n" });
    expect(hashesOf(two)).toContain(hashesOf(one)[0]);
  });

  it("the same line in another file hashes differently", () => {
    const both = locateRepo({ "a.ts": "BAD one\n", "b.ts": "BAD one\n" });
    expect(new Set(hashesOf(both)).size).toBe(2);
  });

  it("hashes the same content alike with CRLF, LF and CR line endings", () => {
    const repo = { "a.ts": "ok\nBAD one\nmore\nBAD one\n" };
    const lf = locateRepo(repo);
    expect(lf).toHaveLength(2);
    expect(hashesOf(locateRepo(repo, (t) => t.replaceAll("\n", "\r\n")))).toEqual(hashesOf(lf));
    expect(hashesOf(locateRepo(repo, (t) => t.replaceAll("\n", "\r")))).toEqual(hashesOf(lf));
  });

  it("a violation past the end of the file is LineOutOfRange", () => {
    const report = {
      rules: [RULE],
      covered: ALL,
      violations: [{ rule: RULE, file: "a.ts", line: 5, col: 1, message: "m" }],
    };

    const r = Effect.runSync(
      locate(report, ROOT).pipe(
        Effect.provideService(FileSystem.FileSystem, memFs(new Map([[`${ROOT}/a.ts`, "x\ny"]]))),
        Effect.result,
      ),
    );

    expect(r._tag).toBe("Failure");

    if (r._tag === "Failure") {
      expect(r.failure).toMatchObject({ _tag: "LineOutOfRange", file: "a.ts", line: 5, lines: 2 });
    }
  });

  it("fails naming the file when it cannot be read", () => {
    const r = Effect.runSync(
      locate(reportOf({ "gone.ts": "BAD\n" }), ROOT).pipe(
        Effect.provideService(FileSystem.FileSystem, memFs(new Map())),
        Effect.result,
      ),
    );

    expect(r._tag).toBe("Failure");

    if (r._tag === "Failure") expect(r.failure.file).toBe(`${ROOT}/gone.ts`);
  });
});

describe("applyBaselines", () => {
  const repo = { "a.ts": "BAD one\nBAD two\n" };

  it("passes when every violation is in the baseline", () => {
    const located = locateRepo(repo);
    const [r] = applyBaselines(located, [rule(baselineFor(located))], ALL, BOTH);
    expect(r).toMatchObject({ rule: RULE, baselineCount: 2, count: 2, fixed: [], verdict: "pass" });
  });

  it("reports fixed hashes and still passes", () => {
    const full = locateRepo(repo);

    const [r] = applyBaselines(
      locateRepo({ "a.ts": "BAD one\n" }),
      [rule(baselineFor(full))],
      ALL,
      BOTH,
    );

    expect(r).toMatchObject({ baselineCount: 2, count: 1, verdict: "pass" });
    expect(r?.fixed).toEqual([full[1]?.hash]);
  });

  it("fails on a violation outside the baseline", () => {
    const old = baselineFor(locateRepo({ "a.ts": "BAD one\n" }));
    const [r] = applyBaselines(locateRepo(repo), [rule(old)], ALL, BOTH);
    expect(r?.verdict).toBe("fail");
    expect(r?.newViolations.map((v) => v.line)).toEqual([2]);
  });

  it("treats a rule without a baseline as empty", () => {
    const [r] = applyBaselines(locateRepo(repo), [rule()], ALL, BOTH);
    expect(r).toMatchObject({ baselineCount: 0, count: 2, verdict: "fail" });
  });
});

describe("partial coverage", () => {
  const both = { "a.ts": "BAD one\n", "b.ts": "BAD two\n" };
  const full = locateRepo(both);
  const aOnly = locateRepo({ "a.ts": "BAD one\n" });

  it("A: a run covering only a.ts keeps the b.ts entries, they are not fixed", () => {
    const covered = [{ rule: RULE, files: ["a.ts"] }];
    const [r] = applyBaselines(aOnly, [rule(baselineFor(full))], covered, BOTH);
    expect(r).toMatchObject({ baselineCount: 2, count: 2, fixed: [], verdict: "pass" });
    const out = Effect.runSync(rebaseline(aOnly, [rule(baselineFor(full))], covered, BOTH));
    expect(out).toEqual([baselineFor(full)]);
  });

  it("A: a covered file's fixed entry is still dropped while the uncovered one stays", () => {
    const covered = [{ rule: RULE, files: ["a.ts"] }];
    const out = Effect.runSync(rebaseline([], [rule(baselineFor(full))], covered, BOTH));
    expect(out).toEqual([baselineFor(full.filter((l) => l.violation.file === "b.ts"))]);
  });

  it("B: a rule that did not run keeps its whole baseline", () => {
    const [r] = applyBaselines([], [rule(baselineFor(full))], [], BOTH);
    expect(r).toMatchObject({ baselineCount: 2, count: 2, fixed: [], verdict: "pass" });
    const out = Effect.runSync(rebaseline([], [rule(baselineFor(full))], [], BOTH));
    expect(out).toEqual([baselineFor(full)]);
  });

  it("B: another rule's coverage does not cover this rule", () => {
    const covered = [{ rule: "other", files: ["a.ts", "b.ts"] }];
    const [r] = applyBaselines([], [rule(baselineFor(full))], covered, BOTH);
    expect(r).toMatchObject({ count: 2, fixed: [] });
  });
});

describe("deleted files", () => {
  const full = locateRepo({ "a.ts": "BAD one\n", "b.ts": "BAD two\n" });
  const onlyA = new Set(["a.ts"]);
  const aCovered = [{ rule: RULE, files: ["a.ts"] }];
  const bOnly = full.filter((l) => l.violation.file === "b.ts");
  const aLocated = full.filter((l) => l.violation.file === "a.ts");

  it("drops the entries of a deleted file, even though it is not covered", () => {
    const [r] = applyBaselines(aLocated, [rule(baselineFor(full))], aCovered, onlyA);
    expect(r).toMatchObject({ baselineCount: 2, count: 1, verdict: "pass" });
    expect(r?.fixed).toEqual(bOnly.map((l) => l.hash));
    const out = Effect.runSync(rebaseline(aLocated, [rule(baselineFor(full))], aCovered, onlyA));
    expect(out).toEqual([baselineFor(aLocated)]);
  });

  it("keeps the entries of a file that is present but not covered", () => {
    const out = Effect.runSync(rebaseline(aLocated, [rule(baselineFor(full))], aCovered, BOTH));
    expect(out).toEqual([baselineFor(full)]);
  });
});

describe("rebaseline", () => {
  const run = (
    located: ReadonlyArray<LocatedViolation>,
    loaded: LoadedRule,
    covered: typeof ALL = ALL,
  ) => Effect.runSync(rebaseline(located, [loaded], covered, BOTH).pipe(Effect.result));

  it("removes fixed locations and lowers count", () => {
    const full = locateRepo({ "a.ts": "BAD one\nBAD two\n" });
    const r = run(locateRepo({ "a.ts": "BAD two\n" }), rule(baselineFor(full)));
    expect(r._tag === "Success" && r.success).toEqual([baselineFor(full.slice(1))]);
  });

  it("is a no-op when nothing was fixed", () => {
    const full = locateRepo({ "a.ts": "BAD one\n" });
    const r = run(full, rule(baselineFor(full)));
    expect(r._tag === "Success" && r.success).toEqual([baselineFor(full)]);
  });

  it("refuses to grow, naming the new violations", () => {
    const old = baselineFor(locateRepo({ "a.ts": "BAD one\n" }));
    const r = run(locateRepo({ "a.ts": "BAD one\nBAD two\n" }), rule(old));
    expect(r._tag).toBe("Failure");

    if (r._tag === "Failure") {
      expect(r.failure._tag).toBe("BaselineWouldGrow");
      expect(r.failure.violations.map((v) => v.line)).toEqual([2]);
      expect(r.failure.message).toContain("a.ts:2:1");
    }
  });

  it("skips rules that have no baseline", () => {
    const r = run([], rule());
    expect(r._tag === "Success" && r.success).toEqual([]);
  });
});
