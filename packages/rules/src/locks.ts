import type { RulePackage } from "@trellis/schema";
import { RuleLoadError } from "./types.js";

/** The scope a locked rule must have: every TS file, nothing excluded. */
export const lockedScopeInclude: ReadonlyArray<string> = ["**/*.{ts,tsx,mts,cts}"];

/** Rule ids that cannot be weakened (RULES-05, ADR-0002 M2-06 amendment). */
export const lockedRuleIds: ReadonlyArray<string> = ["no-suppressions", "no-focused-tests"];

export const isLocked = (id: string): boolean => lockedRuleIds.includes(id);

const allowKey = /(^|[\s{,])["']?allow["']?\s*:/m;

const locked = (pkg: RulePackage, path: string, what: string, fix: string) =>
  new RuleLoadError({
    reason: "locked-rule",
    rule: pkg.id,
    path,
    fix,
    message: `rule ${pkg.id} is locked and cannot be weakened: ${what}`,
  });

/** The first way a locked package is weakened, or `undefined` when it is clean. */
export const lockViolation = (
  pkg: RulePackage,
  dir: string,
  configText: string | undefined,
): RuleLoadError | undefined => {
  if (!isLocked(pkg.id)) return undefined;
  const path = `${dir}/rule.yaml`;
  const need = JSON.stringify(lockedScopeInclude);
  if (pkg.scope.exclude !== undefined) {
    return locked(pkg, path, "it sets scope.exclude", "Remove scope.exclude from rule.yaml.");
  }
  const include = pkg.scope.include;
  if (include.length !== 1 || include[0] !== lockedScopeInclude[0]) {
    return locked(
      pkg,
      path,
      `scope.include is ${JSON.stringify(include)}, not ${need}`,
      `Set scope.include to ${need} in rule.yaml.`,
    );
  }
  if (pkg.baseline !== undefined) {
    return locked(pkg, path, `it sets baseline ${pkg.baseline}`, "Remove baseline from rule.yaml.");
  }
  if (configText !== undefined && allowKey.test(configText)) {
    return locked(
      pkg,
      `${dir}/${pkg.config ?? ""}`,
      "its config has an allow key",
      `Remove the allow key from ${pkg.config ?? "the config"}.`,
    );
  }
  return undefined;
};
