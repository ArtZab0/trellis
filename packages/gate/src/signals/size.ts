import type { DiffFile } from "../diff.js";
import { baseName, baseOf, headOf } from "./text.js";
import { Option } from "effect";
import type { Detector } from "./types.js";

const excluded = (path: string): boolean =>
  /(?:^|\/)fixtures\//.test(path) ||
  /^schemas\//.test(path) ||
  ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "CODEOWNERS"].includes(baseName(path));

const linesOf = (text: string): ReadonlyArray<string> => (text === "" ? [] : text.split("\n"));

const tally = (lines: ReadonlyArray<string>): ReadonlyMap<string, number> =>
  lines.reduce(
    (counts, line) => counts.set(line, (counts.get(line) ?? 0) + 1),
    new Map<string, number>(),
  );

const changedLines = (file: DiffFile): number => {
  const [before, after] = [tally(linesOf(baseOf(file))), tally(linesOf(headOf(file)))];
  const keys = new Set([...before.keys(), ...after.keys()]);

  return Array.from(keys).reduce(
    (sum, line) => sum + Math.abs((after.get(line) ?? 0) - (before.get(line) ?? 0)),
    0,
  );
};

/** More changed lines than `maxPrLines`, not counting generated files and fixtures. */
export const maxPrLines: Detector = (diff, limits) => {
  const total = diff
    .filter((file) => !excluded(file.path))
    .reduce((sum, file) => sum + changedLines(file), 0);

  return total > limits.maxPrLines
    ? Option.some({
        tier: 2,
        reason: `max-pr-lines: ${String(total)} changed lines exceed ${String(limits.maxPrLines)}`,
      })
    : Option.none();
};
