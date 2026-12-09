import { Predicate, Result, Schema } from "effect";
import { isMap, LineCounter, parseDocument, stringify } from "yaml";
import { InvalidContract, InvalidYaml, type LoadError, UnsupportedVersion } from "./errors.js";
import { fixOf, messageOf, type Problem, problems, renderPath } from "./issues.js";

/** A contract a loader can read: its schema, its name in docs/CONTRACTS.md, and the version it reads. */
export interface Contract<A> {
  readonly name: string;
  readonly version: number;
  readonly schema: Schema.Codec<A, unknown>;
}

const rangeStart = (node: unknown): number | undefined => {
  if (typeof node !== "object" || Predicate.isNull(node)) return undefined;

  if (!("range" in node) || !Array.isArray(node.range)) return undefined;
  const start: unknown = node.range[0];

  return typeof start === "number" ? start : undefined;
};

type ParsedDocument = ReturnType<typeof parseDocument>;

interface Position {
  readonly line: number;
  readonly column: number;
}

const position = (
  doc: ParsedDocument,
  lines: LineCounter,
  path: ReadonlyArray<PropertyKey>,
): Position => {
  const depths = Array.from({ length: path.length + 1 }, (_, i) => path.length - i);

  for (const depth of depths) {
    const node: unknown = depth === 0 ? doc.contents : doc.getIn(path.slice(0, depth), true);
    const start = rangeStart(node);

    if (start !== undefined) {
      const { line, col } = lines.linePos(start);

      return { line, column: col };
    }
  }

  return { line: 1, column: 1 };
};

const syntaxFailure = (file: string, doc: ParsedDocument): LoadError | undefined => {
  const syntax = doc.errors[0];

  if (syntax === undefined) return undefined;
  const at = syntax.linePos?.[0] ?? { line: 1, col: 1 };

  return new InvalidYaml({
    file,
    line: at.line,
    column: at.col,
    path: "",
    message: (syntax.message.split("\n")[0] ?? "Invalid YAML").replace(
      / at line \d+, column \d+:$/,
      "",
    ),
    fix: "Fix the YAML syntax at this position.",
  });
};

const notMappingFailure = (file: string, contract: string): LoadError =>
  new InvalidContract({
    file,
    line: 1,
    column: 1,
    path: "",
    message: "Expected a YAML mapping at the top level",
    fix: `Write the file as key: value pairs; see docs/CONTRACTS.md (${contract}).`,
  });

const versionFailure = (
  file: string,
  doc: ParsedDocument,
  lines: LineCounter,
  contract: { readonly name: string; readonly version: number },
): LoadError | undefined => {
  const declared: unknown = doc.get("version");

  if (typeof declared !== "number" || declared === contract.version) return undefined;

  return new UnsupportedVersion({
    file,
    ...position(doc, lines, ["version"]),
    path: "version",
    message: `Unsupported version ${String(declared)}; this Trellis reads ${contract.name} version ${String(contract.version)}`,
    fix: `Upgrade Trellis to a release that reads version ${String(declared)}, or rewrite the file in the version ${String(contract.version)} format (docs/CONTRACTS.md).`,
  });
};

const contractFailure = (
  file: string,
  contract: string,
  located: ReadonlyArray<{ readonly problem: Problem; readonly at: Position }>,
): LoadError => {
  const first = located[0];

  return new InvalidContract({
    file,
    line: first?.at.line ?? 1,
    column: first?.at.column ?? 1,
    path: first === undefined ? "" : renderPath(first.problem.path),
    message: first === undefined ? "Invalid contract" : messageOf(first.problem),
    fix: first === undefined ? "See docs/CONTRACTS.md." : fixOf(first.problem, contract),
  });
};

/**
 * Parses a contract file's text. Fails with the first problem in file order, located by line and
 * column, with a one-line fix.
 */
export const parseContract = <A>(
  contract: Contract<A>,
  file: string,
  text: string,
): Result.Result<A, LoadError> => {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, uniqueKeys: true });

  const early =
    syntaxFailure(file, doc) ??
    (isMap(doc.contents) ? undefined : notMappingFailure(file, contract.name)) ??
    versionFailure(file, doc, lines, contract);

  if (early !== undefined) return Result.fail(early);

  const decoded = Schema.decodeUnknownResult(contract.schema, {
    errors: "all",
    onExcessProperty: "error",
  })(doc.toJS());

  if (Result.isSuccess(decoded)) return Result.succeed(decoded.success);

  const located = problems(decoded.failure.issue)
    .map((problem) => ({ problem, at: position(doc, lines, problem.path) }))
    .sort((a, b) => a.at.line - b.at.line || a.at.column - b.at.column);

  return Result.fail(contractFailure(file, contract.name, located));
};

/** Prints a decoded contract value as YAML that {@link parseContract} reads back unchanged. */
export const printContract = (value: unknown): string => stringify(value);
