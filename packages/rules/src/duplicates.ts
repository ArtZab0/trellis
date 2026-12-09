import { isLocked } from "./locks.js";
import { RuleLoadError } from "./types.js";

const base = (dir: string): string => dir.replace(/\/+$/, "").split("/").pop() ?? dir;

/** The repeated rule ids and one error per extra copy. */
export interface Duplicates {
  readonly ids: ReadonlySet<string>;
  readonly errors: ReadonlyArray<RuleLoadError>;
}

/**
 * Rule ids claimed by more than one directory. A directory claims the id equal to its name
 * (`id-mismatch` makes that the id of any package that loads), so a copy that failed to load
 * still counts. Paths are sorted, so the errors are deterministic: each copy after the first is
 * an error naming the first path and its own. `ids` are all repeated ids; callers drop every copy.
 */
export const findDuplicates = (dirs: ReadonlyArray<string>): Duplicates => {
  const byId = new Map<string, Array<string>>();

  for (const dir of dirs) byId.set(base(dir), [...(byId.get(base(dir)) ?? []), dir]);
  const errors: Array<RuleLoadError> = [];
  const ids = new Set<string>();

  for (const [id, copies] of byId) {
    const [first, ...rest] = [...copies].sort();

    if (first === undefined || rest.length === 0) continue;
    ids.add(id);
    const lock = isLocked(id);

    for (const dir of rest) {
      errors.push(
        new RuleLoadError({
          reason: lock ? "locked-rule" : "duplicate-id",
          rule: id,
          path: dir,
          fix: `Keep one package for ${id}: remove ${dir} or ${first}.`,
          message: `rule ${id}: defined twice, in ${first} and ${dir}${lock ? " (locked rules cannot be redefined)" : ""}`,
        }),
      );
    }
  }

  return { ids, errors };
};
