import ts from "typescript";
import { type Check, MARKERS, type Marker } from "./trellis-config.js";

/** A comment finding: where, and an optional extra sentence for the message. */
export interface CommentFinding {
  readonly line: number;
  readonly col: number;
  readonly suffix: string;
}

interface Comment {
  readonly pos: number;
  readonly end: number;
  readonly text: string;
}

/**
 * The comment without its opener and the whitespace after it. A line comment loses `//` or
 * `///` only. A block comment loses `/*`, `/**` or a `/*!` banner mark, then whitespace and `*`s.
 */
const body = (c: Comment): string =>
  c.text.startsWith("//")
    ? c.text.replace(/^\/\/\/?\s*/, "")
    : c.text.replace(/^\/\*+!?[\s*]*/, "");

/** The last non-empty line of a block comment without leading whitespace, `*`, `/` and the closing `*\/`. */
const lastLine = (c: Comment): string =>
  c.text
    .split("\n")
    .map((l) => l.replace(/^[\s*/]+/, "").replace(/\s*\*\/$/, ""))
    .filter((l) => l !== "")
    .at(-1) ?? "";

const TS_LAST_LINE: ReadonlyArray<Marker> = ["@ts-ignore", "@ts-expect-error"];

/**
 * How each marker is recognized: as a directive, i.e. at the start of the comment body, the way
 * ESLint, TypeScript, biome and the others read them. Prose that mentions a marker is no directive.
 */
const DIRECTIVE: Readonly<Record<Marker, RegExp>> = {
  "eslint-disable": /^eslint-disable(?!\w)/,
  "eslint-config": /^eslint\s+[^\s:]+\s*:\s*["']?(?:(?:off|warn|error|[012])(?!\w)|\[)/,
  "@ts-ignore": /^@ts-ignore(?![\w-])/,
  "@ts-expect-error": /^@ts-expect-error(?![\w-])/,
  "@ts-nocheck": /^@ts-nocheck(?![\w-])/,
  "biome-ignore": /^biome-ignore(?!\w)/,
  "oxlint-disable": /^oxlint-disable(?!\w)/,
  "trellis-ignore": /^trellis-ignore(?!\w)/,
  "istanbul-ignore": /^istanbul\s+ignore(?!\w)/,
  "c8-ignore": /^c8\s+ignore(?!\w)/,
  "v8-ignore": /^v8\s+ignore(?!\w)/,
  "stryker-disable": /^Stryker\s+disable(?!\w)/,
  "jscpd:ignore-start": /^jscpd:ignore-start(?![\w-])/,
  "jscpd:ignore-end": /^jscpd:ignore-end(?![\w-])/,
  "node:coverage": /^node:coverage(?![\w-])/,
  "tslint:disable": /^tslint:disable(?!\w)/,
  "deno-lint-ignore": /^deno-lint-ignore(?!\w)/,
};

/** The suppression markers a comment is a directive for. `eslint-enable` and `eslint-env` are not. */
const markersIn = (c: Comment): ReadonlyArray<Marker> => {
  const text = body(c);
  const block = c.text.startsWith("/*");
  const last = block ? lastLine(c) : "";
  return MARKERS.filter(
    (m) =>
      (DIRECTIVE[m].test(text) && (block || m !== "eslint-config")) ||
      (TS_LAST_LINE.includes(m) && DIRECTIVE[m].test(last)),
  );
};

/** Comments in the trivia that starts at `pos`: the rest of the line, then the following lines. */
const commentsAt = (text: string, pos: number): ReadonlyArray<Comment> => {
  const out = new Map<number, Comment>();
  // The callback must return nothing: a truthy result stops the iteration.
  const add = (p: number, end: number): void => {
    out.set(p, { pos: p, end, text: text.slice(p, end) });
  };
  ts.forEachTrailingCommentRange(text, pos, add);
  ts.forEachLeadingCommentRange(text, pos, add);
  return [...out.values()].sort((a, b) => a.pos - b.pos);
};

const isJsDoc = (n: ts.Node): boolean =>
  n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode;

/**
 * Every comment of the file once. A comment is in the trivia in front of exactly one token, so
 * the leaves of the tree (tokens included, JSX text and JSDoc nodes excluded) cover them all.
 */
const collect = (sf: ts.SourceFile): ReadonlyArray<Comment> => {
  const out = new Map<number, Comment>();
  const walk = (n: ts.Node): void => {
    const kids = n.getChildren(sf).filter((k) => !isJsDoc(k));
    if (kids.length > 0) {
      kids.forEach(walk);
      return;
    }
    if (n.kind === ts.SyntaxKind.JsxText) return;
    for (const c of commentsAt(sf.text, n.getFullStart())) out.set(c.pos, c);
  };
  walk(sf);
  return [...out.values()].sort((a, b) => a.pos - b.pos);
};

const isExported = (n: ts.Node): boolean =>
  ts.isExportAssignment(n) ||
  (ts.canHaveModifiers(n) &&
    (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword));

/** A JSDoc block with nothing but whitespace and `*`s in it. */
const isEmptyDoc = (text: string): boolean =>
  text.length < 5 ||
  text
    .slice(3)
    .replace(/\*\/$/, "")
    .split("\n")
    .every((l) => l.replace(/^\s*\*+/, "").trim() === "");

/** Adds the JSDoc block directly before `node` (the last comment in front of it) to `docs`. */
const attach = (sf: ts.SourceFile, node: ts.Node, docs: Set<number>): void => {
  const start = node.getStart(sf);
  const last = commentsAt(sf.text, node.getFullStart())
    .filter((c) => c.end <= start)
    .at(-1);
  if (last?.text.startsWith("/**") === true && !isEmptyDoc(last.text)) docs.add(last.pos);
};

/** Members of a type: each may carry a doc comment; nested object types are walked too. */
const typeMembers = (sf: ts.SourceFile, type: ts.TypeNode | undefined, docs: Set<number>): void => {
  if (type === undefined) return;
  if (ts.isTypeLiteralNode(type)) members(sf, type.members, docs);
  else if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type)) {
    type.types.forEach((t) => {
      typeMembers(sf, t, docs);
    });
  } else if (ts.isParenthesizedTypeNode(type)) typeMembers(sf, type.type, docs);
};

const members = (
  sf: ts.SourceFile,
  list: ReadonlyArray<ts.Node & { readonly type?: ts.TypeNode }>,
  docs: Set<number>,
): void => {
  for (const m of list) {
    attach(sf, m, docs);
    typeMembers(sf, m.type, docs);
  }
};

const isAmbientModule = (n: ts.Node): boolean =>
  ts.isModuleDeclaration(n) &&
  (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.DeclareKeyword);

/**
 * Documents `node`, its members and, for a namespace, its statements. In an ambient module
 * (`declare module`, `declare namespace`, `declare global`) everything is public API (`open`);
 * in a plain `export namespace` only the statements that are themselves exported are.
 */
const documentExported = (
  sf: ts.SourceFile,
  node: ts.Node,
  docs: Set<number>,
  open: boolean,
): void => {
  attach(sf, node, docs);
  if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) {
    members(sf, node.members, docs);
  } else if (ts.isEnumDeclaration(node)) {
    members(sf, node.members, docs);
  } else if (ts.isTypeAliasDeclaration(node)) {
    typeMembers(sf, node.type, docs);
  } else if (ts.isModuleDeclaration(node) && node.body !== undefined) {
    const inner = open || isAmbientModule(node);
    if (ts.isModuleDeclaration(node.body)) documentExported(sf, node.body, docs, inner);
    else if (ts.isModuleBlock(node.body)) {
      for (const s of node.body.statements) {
        if (inner || isExported(s)) documentExported(sf, s, docs, inner);
      }
    }
  }
};

/** Starts of the JSDoc blocks that document an exported declaration or one of its members. */
const publicDocs = (sf: ts.SourceFile): ReadonlySet<number> => {
  const docs = new Set<number>();
  for (const s of sf.statements) {
    if (isExported(s) || isAmbientModule(s)) documentExported(sf, s, docs, false);
  }
  return docs;
};

const TRIPLE_SLASH = /^\/\/\/\s*<[^>]+\/>/;
const LICENSE = /^(?:Copyright\b|\(c\)|SPDX-License-Identifier:)/i;
const ADR_REF = /ADR-\d{4}|docs\/adr\//;

const WHY_SUFFIX =
  ': a "WHY:" comment must reference an ADR (ADR-NNNN or docs/adr/...); other allowed comments are public-API JSDoc, license headers and triple-slash directives';

/** Classifies one comment under the `comments` check: the finding suffix, or `undefined` if allowed. */
const commentVerdict = (
  c: Comment,
  allow: ReadonlyArray<string>,
  docs: ReadonlySet<number>,
  firstCode: number,
): string | undefined => {
  const text = body(c);
  if (markersIn(c).length > 0) return undefined;
  if (TRIPLE_SLASH.test(c.text)) return undefined;
  if (c.end <= firstCode && LICENSE.test(text)) return undefined;
  if (docs.has(c.pos)) return undefined;
  if (allow.some((p) => text.startsWith(p))) return undefined;
  if (text.startsWith("WHY:")) return ADR_REF.test(c.text) ? undefined : WHY_SUFFIX;
  return "";
};

/**
 * Findings of a `comments` or `suppressions` check in one parsed file, at each comment's start.
 * `suppressions` flags a comment holding a marker that is not in `allow`; `comments` flags every
 * comment that is not one of the allowed forms (see the engine doc).
 */
export const commentFindings = (
  sf: ts.SourceFile,
  check: Extract<Check, { readonly check: "comments" | "suppressions" }>,
): ReadonlyArray<CommentFinding> => {
  const all = collect(sf);
  const docs = check.check === "comments" ? publicDocs(sf) : new Set<number>();
  const firstCode = (sf.statements[0] ?? sf.endOfFileToken).getStart(sf);
  const at = (c: Comment, suffix: string): CommentFinding => {
    const p = sf.getLineAndCharacterOfPosition(c.pos);
    return { line: p.line + 1, col: p.character + 1, suffix };
  };
  return all.flatMap((c): ReadonlyArray<CommentFinding> => {
    if (check.check === "suppressions") {
      const hit = markersIn(c).some((m) => !check.allow.some((a) => a === m));
      return hit ? [at(c, "")] : [];
    }
    const verdict = commentVerdict(c, check.allow, docs, firstCode);
    return verdict === undefined ? [] : [at(c, verdict)];
  });
};
