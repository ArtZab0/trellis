import { Predicate } from "effect";
import {
  at,
  baseName,
  baseOf,
  filesWhere,
  found,
  headOf,
  strings,
  type Tree,
  yamlOf,
} from "./text.js";
import type { Detector } from "./types.js";

type Numbers = ReadonlyMap<string, number>;

const numbers = (value: Tree, prefix: string): Numbers => {
  if (Predicate.isNumber(value)) return new Map([[prefix, value]]);

  if (!Predicate.isObject(value) || Array.isArray(value)) return new Map();

  return new Map(
    Object.entries(value).flatMap(([key, child]) =>
      Array.from(numbers(child, prefix === "" ? key : `${prefix}.${key}`)),
    ),
  );
};

const limitKey = /^(?:budgets|gate\.bounds|breaker)\.|max/i;

/** A numeric limit (max, budget, bound, breaker) in project config went up. */
export const thresholdRaise: Detector = (diff) =>
  found(
    2,
    "threshold-raise",
    filesWhere(diff, (path) => /(?:^|\/)(?:trellis|constitution)\.yaml$/.test(path)).flatMap(
      (file) => {
        const before = numbers(yamlOf(baseOf(file)), "");

        return Array.from(numbers(yamlOf(headOf(file)), ""))
          .filter(([key, value]) => limitKey.test(key) && value > (before.get(key) ?? value))
          .map(([key]) => `${file.path} ${key}`);
      },
    ),
  );

/** A rule's `include` lost a glob, or a scope gained an `exclude`. */
export const scopeNarrow: Detector = (diff) =>
  found(
    2,
    "scope-narrow",
    filesWhere(diff, (path) => baseName(path) === "rule.yaml" || baseName(path) === "trellis.yaml")
      .filter((file) => {
        const rule = baseName(file.path) === "rule.yaml";
        const includePath = rule ? ["scope", "include"] : ["rules", "dirs"];
        const excludePath = rule ? ["scope", "exclude"] : ["rules", "exclude"];
        const [baseData, headData] = [yamlOf(baseOf(file)), yamlOf(headOf(file))];
        const included = strings(at(headData, includePath));
        const excluded = strings(at(baseData, excludePath));

        return (
          strings(at(baseData, includePath)).some((glob) => !included.includes(glob)) ||
          strings(at(headData, excludePath)).some((glob) => !excluded.includes(glob))
        );
      })
      .map((file) => file.path),
  );

/** The constitution's `tier2`/`tier3` globs changed. */
export const tierGlobEdit: Detector = (diff) =>
  found(
    3,
    "tier-glob-edit",
    filesWhere(diff, (path) => baseName(path) === "constitution.yaml")
      .filter((file) =>
        ["tier2", "tier3"].some(
          (tier) =>
            JSON.stringify(strings(at(yamlOf(baseOf(file)), ["paths", tier]))) !==
            JSON.stringify(strings(at(yamlOf(headOf(file)), ["paths", tier]))),
        ),
      )
      .map((file) => file.path),
  );
