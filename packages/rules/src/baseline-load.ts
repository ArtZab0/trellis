import type { Baseline, RulePackage } from "@trellis/schema";
import { baselineContract, loadContract } from "@trellis/core";
import { Effect, type FileSystem, Option } from "effect";
import { RuleLoadError, type RulePackageError } from "./types.js";

const invalid = (id: string, path: string, problem: string, fix: string) =>
  new RuleLoadError({
    reason: "invalid-baseline",
    rule: id,
    path,
    fix,
    message: `rule ${id}: baseline ${path} ${problem}`,
  });

const firstDuplicate = (hashes: ReadonlyArray<string>): string | undefined => {
  const seen = new Set<string>();
  for (const h of hashes) {
    if (seen.has(h)) return h;
    seen.add(h);
  }
  return undefined;
};

/** The first structural problem of a decoded baseline, if any: what is wrong and how to fix it. */
const problem = (id: string, baseline: Baseline): Option.Option<readonly [string, string]> => {
  if (baseline.rule !== id) {
    return Option.some([
      `names rule ${baseline.rule}, not ${id}`,
      `Set "rule" to ${id} in the baseline.`,
    ]);
  }
  if (baseline.count !== baseline.locations.length) {
    return Option.some([
      `has count ${String(baseline.count)} but ${String(baseline.locations.length)} locations`,
      "Make count equal the number of locations (rebaseline can only lower it).",
    ]);
  }
  const dup = firstDuplicate(baseline.locations.map((l) => l.hash));
  if (dup !== undefined) {
    return Option.some([
      `lists the hash ${dup} more than once`,
      "Remove the duplicate location; every hash must be unique.",
    ]);
  }
  return Option.none();
};

/**
 * Loads the baseline a manifest names (through core's `Baseline` contract) and checks it:
 * `rule` equals the id, `count` equals the number of locations and hashes are unique
 * (`invalid-baseline`). A missing file is `invalid-baseline` too; a file that does not
 * parse is a `LoadError`. `none` when the manifest sets no `baseline`.
 */
export const checkBaseline = (
  dir: string,
  pkg: RulePackage,
): Effect.Effect<Option.Option<Baseline>, RulePackageError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    if (pkg.baseline === undefined) return Option.none();
    const path = `${dir}/${pkg.baseline}`;
    const baseline = yield* loadContract(baselineContract, path).pipe(
      Effect.catchTag("ReadFailed", (e) =>
        Effect.fail(
          invalid(
            pkg.id,
            path,
            `cannot be read: ${e.message}`,
            `Create ${path}, or remove baseline from the manifest.`,
          ),
        ),
      ),
    );
    const found = problem(pkg.id, baseline);
    if (Option.isSome(found)) return yield* invalid(pkg.id, path, found.value[0], found.value[1]);
    return Option.some(baseline);
  });
