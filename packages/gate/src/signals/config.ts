import { Option, Predicate } from "effect";
import type { DiffFile } from "../diff.js";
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

const limitKey =
  /^(?:budgets|gate\.bounds|breaker)\.|^gate\.thresholds\.max|(?:[Mm]ax|Max[A-Z]\w*)$/;

const floorKey = /^gate\.thresholds\./;

const loosened = (
  key: string,
  before: Option.Option<number>,
  after: Option.Option<number>,
): boolean => {
  if (limitKey.test(key)) {
    return (
      Option.isSome(after) &&
      Option.match(before, { onNone: () => true, onSome: (old) => after.value > old })
    );
  }

  return (
    floorKey.test(key) &&
    Option.isSome(before) &&
    Option.match(after, { onNone: () => true, onSome: (now) => now < before.value })
  );
};

/** A numeric limit (max, budget, bound, breaker) went up, or a floor (mutation, coverage) went down. */
export const thresholdRaise: Detector = (diff) =>
  found(
    2,
    "threshold-raise",
    filesWhere(diff, (path) => /(?:^|\/)(?:trellis|constitution)\.yaml$/.test(path)).flatMap(
      (file) => {
        const before = numbers(yamlOf(baseOf(file)), "");

        const after = numbers(yamlOf(headOf(file)), "");
        const keys = new Set([...before.keys(), ...after.keys()]);

        return Array.from(keys)
          .filter((key) =>
            loosened(
              key,
              Option.fromNullishOr(before.get(key)),
              Option.fromNullishOr(after.get(key)),
            ),
          )
          .map((key) => `${file.path} ${key}`);
      },
    ),
  );

const flagged = (data: Tree): boolean =>
  Option.contains(at(data, ["enabled"]), false) || Option.contains(at(data, ["disabled"]), true);

const ruleDisabled = (file: DiffFile): boolean =>
  baseName(file.path) === "rule.yaml" &&
  (file.change === "deleted" || (!flagged(yamlOf(baseOf(file))) && flagged(yamlOf(headOf(file)))));

/** A rule's `include` lost a glob, or a scope gained an `exclude`. */
export const scopeNarrow: Detector = (diff) =>
  found(
    2,
    "scope-narrow",
    filesWhere(diff, (path) => baseName(path) === "rule.yaml" || baseName(path) === "trellis.yaml")
      .filter((file) => {
        if (ruleDisabled(file)) return true;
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
