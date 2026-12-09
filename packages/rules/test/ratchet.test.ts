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
    configText: Option.none(),
    baseline: Option.fromNullishOr(baseline),
    fixtures: { bad: [], good: [] },
  };
};

type Repo = Record<string, string>;

/** A violation on every line that contains `BAD`. */
const reportOf = (repo: Repo) => ({
  rules: [RULE],
  violations: Object.entries(repo).flatMap(([file, text]) =>
    text
      .split("\n")
      .flatMap((line, i): Violation[] =>
        line.includes("BAD") ? [{ rule: RULE, file, line: i + 1, col: 1, message: "m" }] : [],
      ),
  ),
});

const locateRepo = (repo: Repo) =>
  Effect.runSync(
    locate(reportOf(repo), ROOT).pipe(
      Effect.provideService(
        FileSystem.FileSystem,
        memFs(new Map(Object.entries(repo).map(([f, t]) => [`${ROOT}/${f}`, t]))),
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
    const [r] = applyBaselines(located, [rule(baselineFor(located))]);
    expect(r).toMatchObject({ rule: RULE, baselineCount: 2, count: 2, fixed: [], verdict: "pass" });
  });

  it("reports fixed hashes and still passes", () => {
    const full = locateRepo(repo);
    const [r] = applyBaselines(locateRepo({ "a.ts": "BAD one\n" }), [rule(baselineFor(full))]);
    expect(r).toMatchObject({ baselineCount: 2, count: 1, verdict: "pass" });
    expect(r?.fixed).toEqual([full[1]?.hash]);
  });

  it("fails on a violation outside the baseline", () => {
    const old = baselineFor(locateRepo({ "a.ts": "BAD one\n" }));
    const [r] = applyBaselines(locateRepo(repo), [rule(old)]);
    expect(r?.verdict).toBe("fail");
    expect(r?.newViolations.map((v) => v.line)).toEqual([2]);
  });

  it("treats a rule without a baseline as empty", () => {
    const [r] = applyBaselines(locateRepo(repo), [rule()]);
    expect(r).toMatchObject({ baselineCount: 0, count: 2, verdict: "fail" });
  });
});

describe("rebaseline", () => {
  const run = (located: ReadonlyArray<LocatedViolation>, loaded: LoadedRule) =>
    Effect.runSync(rebaseline(located, [loaded]).pipe(Effect.result));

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
