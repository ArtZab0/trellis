import type { RulePackage } from "@trellis/schema";
import { Option } from "effect";
import { configHash } from "./canonical.js";
import { RuleLoadError } from "./types.js";

/** What a locked rule must be. `configSha256` is the hash of its canonical config (sorted keys). */
export interface LockedSpec {
  readonly engine: RulePackage["engine"];
  readonly kind: RulePackage["kind"];
  readonly tier: RulePackage["tier"];
  readonly include: ReadonlyArray<string>;
  readonly configSha256: string;
}

const include: ReadonlyArray<string> = ["**/*.{ts,tsx,mts,cts}"];

const specs = {
  "no-suppressions": {
    engine: "trellis",
    kind: "structure",
    tier: 1,
    include,
    configSha256: "sha256:388d6b159bfd5cc02c1a491bf8756acf1da045354420be6486f8af9bec112ba8",
  },
  "no-focused-tests": {
    engine: "eslint",
    kind: "api-ban",
    tier: 1,
    include,
    configSha256: "sha256:12122fbd7f2a56eb9930a05c15af98d585068f629ff7d2aed172953ae3aaf3bd",
  },
} satisfies Readonly<Record<string, LockedSpec>>;

/**
 * Locked rules (RULES-05, ADR-0002 M2-06 amendment), by id. A change to a locked rule updates
 * `specs` in the same reviewed commit.
 */
export const lockedSpecs: ReadonlyMap<string, LockedSpec> = new Map(Object.entries(specs));

export const lockedRuleIds: ReadonlyArray<string> = [...lockedSpecs.keys()];

export const isLocked = (id: string): boolean => lockedSpecs.has(id);

const locked = (pkg: RulePackage, path: string, what: string, fix: string) =>
  new RuleLoadError({
    reason: "locked-rule",
    rule: pkg.id,
    path,
    fix,
    message: `rule ${pkg.id} is locked and cannot be weakened: ${what}`,
  });

const differs = (pkg: RulePackage, dir: string, spec: LockedSpec): RuleLoadError | undefined => {
  const path = `${dir}/rule.yaml`;

  const same = (field: string, got: string | number, want: string | number) =>
    got === want
      ? undefined
      : locked(
          pkg,
          path,
          `${field} is ${JSON.stringify(got)}, not ${JSON.stringify(want)}`,
          `Set ${field} to ${JSON.stringify(want)} in rule.yaml.`,
        );

  const inc = JSON.stringify(pkg.scope.include);

  return (
    same("engine", pkg.engine, spec.engine) ??
    same("kind", pkg.kind, spec.kind) ??
    same("tier", pkg.tier, spec.tier) ??
    same("scope.include", inc, JSON.stringify(spec.include))
  );
};

/** The first way a locked package differs from its `lockedSpecs` entry, or `undefined` when clean. */
export const lockViolation = (
  pkg: RulePackage,
  dir: string,
  configText: Option.Option<string>,
): RuleLoadError | undefined => {
  const spec = lockedSpecs.get(pkg.id);

  if (spec === undefined) return undefined;
  const path = `${dir}/rule.yaml`;

  if (pkg.scope.exclude !== undefined) {
    return locked(pkg, path, "it sets scope.exclude", "Remove scope.exclude from rule.yaml.");
  }

  if (pkg.baseline !== undefined) {
    return locked(pkg, path, `it sets baseline ${pkg.baseline}`, "Remove baseline from rule.yaml.");
  }

  const other = differs(pkg, dir, spec);

  if (other !== undefined) return other;

  if (Option.isNone(configText)) {
    return locked(
      pkg,
      path,
      "its config is missing",
      `Set config in rule.yaml to the canonical config for ${pkg.id}.`,
    );
  }

  const hash = configHash(configText.value);

  if (Option.isSome(hash) && hash.value === spec.configSha256) return undefined;

  return locked(
    pkg,
    `${dir}/${pkg.config ?? ""}`,
    `config differs from the canonical config for ${pkg.id}; a change to a locked rule updates lockedSpecs in the same reviewed commit`,
    `Restore the canonical config for ${pkg.id}, or update lockedSpecs in packages/rules/src/locks.ts in a reviewed commit.`,
  );
};
