import { Option } from "effect";
import { baseOf, countOf, found, headOf, isTestFile } from "./text.js";
import type { Detector } from "./types.js";

const cases = /\b(?:it|test)\s*\(/g;
const assertions = /\bexpect\s*\(|\bassert\w*\s*[.(]/g;

/** A test file was deleted, or a modified one has fewer test cases. */
export const testDeletion: Detector = (diff) =>
  found(
    2,
    "test-deletion",
    diff
      .filter((file) => isTestFile(file.path))
      .filter(
        (file) =>
          file.change === "deleted" ||
          (file.change === "modified" &&
            countOf(headOf(file), cases) < countOf(baseOf(file), cases)),
      )
      .map((file) => file.path),
  );

/** A modified test file has fewer `expect`/`assert` calls. */
export const assertionRemoval: Detector = (diff) =>
  found(
    2,
    "assertion-removal",
    diff
      .filter((file) => isTestFile(file.path) && file.change === "modified")
      .filter((file) => countOf(headOf(file), assertions) < countOf(baseOf(file), assertions))
      .map((file) => file.path),
  );

const suppressions =
  /eslint-disable|@ts-(?:ignore|expect-error|nocheck)|istanbul ignore|c8 ignore|\b(?:it|test|describe)\.(?:skip|todo)\b/g;

/** A file has more lint, type, coverage or test suppressions than before. */
export const suppression: Detector = (diff) =>
  found(
    2,
    "suppression",
    diff
      .filter((file) => file.change !== "deleted" && Option.isSome(file.headText))
      .filter((file) => countOf(headOf(file), suppressions) > countOf(baseOf(file), suppressions))
      .map((file) => file.path),
  );
