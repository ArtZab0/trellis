import { Match, Predicate, SchemaIssue } from "effect";

/** One leaf problem found by schema decoding, with its location in the input. */
export interface Problem {
  readonly path: ReadonlyArray<PropertyKey>;
  readonly issue: LeafIssue;
}

/** The issue variants that are leaves of the issue tree (the others only wrap or group issues). */
export type LeafIssue = Extract<
  SchemaIssue.Issue,
  {
    readonly _tag:
      | "Filter"
      | "MissingKey"
      | "UnexpectedKey"
      | "InvalidType"
      | "InvalidValue"
      | "Forbidden"
      | "AnyOf"
      | "OneOf";
  }
>;

const asLeaf = (issue: LeafIssue): LeafIssue => issue;

const format = SchemaIssue.makeFormatterDefault();

/** Flattens an issue tree into leaf problems, each with its full path. */
export const problems = (
  issue: SchemaIssue.Issue,
  path: ReadonlyArray<PropertyKey> = [],
): ReadonlyArray<Problem> => {
  return Match.value(issue).pipe(
    Match.tag("Pointer", (i) => problems(i.issue, [...path, ...i.path])),
    Match.tag("Composite", (i) => i.issues.flatMap((child) => problems(child, path))),
    Match.tag("Encoding", (i) => problems(i.issue, path)),
    Match.orElse((leaf) => [{ path, issue: asLeaf(leaf) }]),
  );
};

/** Renders a path as `adapters.agents[0].runner`. */
export const renderPath = (path: ReadonlyArray<PropertyKey>): string =>
  path.reduce<string>((acc, key) => {
    if (Predicate.isNumber(key)) return `${acc}[${String(key)}]`;
    const name = String(key);

    return acc === "" ? name : `${acc}.${name}`;
  }, "");

/** The one-line message for a problem. */
export const messageOf = (problem: Problem): string => format(problem.issue).split("\n")[0] ?? "";

/** A one-line suggestion for fixing a problem. */
export const fixOf = (problem: Problem, contract: string): string => {
  const key = String(problem.path.at(-1) ?? "");
  const parent = renderPath(problem.path.slice(0, -1));
  const where = parent === "" ? "at the top level" : `under ${parent}`;

  return Match.value(problem.issue).pipe(
    Match.tag("MissingKey", () => `Add the required key "${key}" ${where}.`),
    Match.tag(
      "UnexpectedKey",
      () =>
        `Remove "${key}" ${where}, or fix its spelling; it is not part of the ${contract} format.`,
    ),
    Match.orElse(
      () =>
        `Change ${renderPath(problem.path) || "the file"} so it matches: ${messageOf(problem)}. See docs/CONTRACTS.md (${contract}).`,
    ),
  );
};
