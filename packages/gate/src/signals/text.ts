import { Option, Predicate, Result, Schema } from "effect";
import { type Document, parseDocument, visit } from "yaml";
import type { Diff, DiffFile } from "../diff.js";
import type { Finding } from "./types.js";

/** The text on one side of a change, empty when the file is absent there. */
export const textOf = (side: Option.Option<string>): string => Option.getOrElse(side, () => "");

/** How many times the (global) pattern matches. */
export const countOf = (text: string, pattern: RegExp): number =>
  Array.from(text.matchAll(pattern)).length;

export const baseOf = (file: DiffFile): string => textOf(file.baseText);

export const headOf = (file: DiffFile): string => textOf(file.headText);

export const isTestFile = (path: string): boolean =>
  /\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:__tests__|tests?)\//.test(path);

export const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** The files whose path satisfies `test`. */
export const filesWhere = (diff: Diff, test: (path: string) => boolean): ReadonlyArray<DiffFile> =>
  diff.filter((file) => test(file.path));

/** Some finding when `hits` is non-empty; the reason lists the first few paths. */
export const found = (
  tier: Finding["tier"],
  label: string,
  hits: ReadonlyArray<string>,
): Option.Option<Finding> =>
  hits.length === 0
    ? Option.none()
    : Option.some({ tier, reason: `${label}: ${hits.slice(0, 3).join(", ")}` });

/** Plain YAML data; nulls are read as empty strings. */
export type Tree =
  | number
  | string
  | boolean
  | ReadonlyArray<Tree>
  | { readonly [key: string]: Tree };

const TreeSchema: Schema.Codec<Tree, Tree> = Schema.Union([
  Schema.Number,
  Schema.String,
  Schema.Boolean,
  Schema.Array(Schema.suspend(() => TreeSchema)),
  Schema.Record(
    Schema.String,
    Schema.suspend(() => TreeSchema),
  ),
]);

const plain = (doc: Document): Option.Option<Tree> => {
  visit(doc, {
    Scalar: (_key, node) => {
      if (Predicate.isNull(node.value)) node.value = "";
    },
  });

  return Option.flatMap(
    Result.getSuccess(
      Result.try({
        try: () => {
          const js: unknown = doc.toJS();

          return js;
        },
        catch: () => undefined,
      }),
    ),
    Schema.decodeUnknownOption(TreeSchema),
  );
};

/** A YAML (or JSON) text as plain data; empty when it is blank or does not parse. */
export const yamlOf = (text: string): Tree => {
  const doc = parseDocument(text);

  return doc.errors.length > 0 ? {} : Option.getOrElse(plain(doc), () => ({}));
};

/** The value at a key path inside parsed data, if present. */
export const at = (data: Tree, path: ReadonlyArray<string>): Option.Option<Tree> =>
  path.reduce<Option.Option<Tree>>(
    (node, key) =>
      Option.flatMap(node, (value) =>
        Predicate.isObject(value) && !Array.isArray(value)
          ? Option.fromNullishOr(value[key])
          : Option.none(),
      ),
    Option.some(data),
  );

/** The strings of an array value; empty for anything else. */
export const strings = (value: Option.Option<Tree>): ReadonlyArray<string> =>
  Option.match(value, {
    onNone: () => [],
    onSome: (tree) => (Array.isArray(tree) ? tree.filter(Predicate.isString) : []),
  });
