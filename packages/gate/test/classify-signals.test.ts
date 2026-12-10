import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Option } from "effect";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Diff, DiffFile } from "../src/index.js";
import { detectSignals, detectors } from "../src/signals/index.js";
import type { SignalName } from "../src/signals/index.js";

const root = join(import.meta.dirname, "fixtures", "classify");

const tree = (dir: string, prefix = ""): ReadonlyMap<string, string> =>
  new Map(
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      const path = prefix === "" ? name : `${prefix}/${name}`;

      return statSync(full).isDirectory()
        ? Array.from(tree(full, path))
        : [[path, readFileSync(full, "utf8")] as const];
    }),
  );

const change = (hasBase: boolean, hasHead: boolean): DiffFile["change"] =>
  !hasBase ? "added" : hasHead ? "modified" : "deleted";

/** The diff between a fixture's `base` and `head` trees; unchanged files are left out. */
const diffOf = (name: string): Diff => {
  const [base, head] = [tree(join(root, name, "base")), tree(join(root, name, "head"))];

  return Array.from(new Set([...base.keys(), ...head.keys()]))
    .sort()
    .filter((path) => base.get(path) !== head.get(path))
    .map((path) => ({
      path,
      change: change(base.has(path), head.has(path)),
      baseText: Option.fromNullishOr(base.get(path)),
      headText: Option.fromNullishOr(head.get(path)),
    }));
};

const limits = { maxPrLines: 400 };

const expected: ReadonlyArray<readonly [SignalName, 2 | 3]> = [
  ["test-deletion", 2],
  ["assertion-removal", 2],
  ["suppression", 2],
  ["threshold-raise", 2],
  ["scope-narrow", 2],
  ["tier-glob-edit", 3],
  ["dependency-add", 2],
  ["lockfile-change", 2],
  ["migration-add", 2],
  ["env-var-add", 2],
  ["max-pr-lines", 2],
];

describe("classify signals", () => {
  for (const [signal, tier] of expected) {
    it(`GATE-04 ${signal}`, () => {
      const found = detectSignals(diffOf(signal), limits);

      expect(found.map((finding) => finding.signal)).toContain(signal);

      const own = found.find((finding) => finding.signal === signal);

      expect(own?.tier).toBe(tier);
      expect(own?.reason.startsWith(`${signal}:`)).toBe(true);
    });
  }

  it.each([
    ["scope-narrow-disabled", true],
    ["scope-narrow-removed", true],
    ["threshold-lowered", true],
    ["threshold-tightened", false],
  ])("GATE-04 loosening fixture %s", (name, fires) => {
    const names = detectSignals(diffOf(name), limits).map((finding) => finding.signal);

    expect(names.some((signal) => signal === "scope-narrow" || signal === "threshold-raise")).toBe(
      fires,
    );
  });

  it("GATE-04 no signal on a plain edit", () => {
    expect(detectSignals(diffOf("none"), limits)).toEqual([]);
  });

  it("GATE-04 every signal has a detector", () => {
    expect(Object.keys(detectors).sort()).toEqual(expected.map(([signal]) => signal).sort());
  });

  it("GATE-04 detectors are pure and total on arbitrary text", () => {
    fc.assert(
      fc.property(
        fc.string(),
        fc.string(),
        fc.constantFrom("a.test.ts", "package.json", "x.yaml"),
        (a, b, path) => {
          const diff: Diff = [
            { path, change: "modified", baseText: Option.some(a), headText: Option.some(b) },
          ];

          expect(detectSignals(diff, limits)).toEqual(detectSignals(diff, limits));
        },
      ),
    );
  });
});
