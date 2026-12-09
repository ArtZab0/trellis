import { Result } from "effect";
import ts from "typescript";

/** One thing the size/complexity/params checks measure: a function-like node or a class initializer. */
export interface Measured {
  readonly line: number;
  readonly col: number;
  /** Physical lines from the first to the last line of the node. */
  readonly lines: number;
  /** Parameters, `this` excluded; `undefined` for class field initializers and static blocks. */
  readonly params: number | undefined;
  /** Cyclomatic complexity as ESLint's classic `complexity` rule counts it. */
  readonly complexity: number;
}

/** Everything the four checks need from one file, computed in one parse. */
export interface FileFacts {
  /** Newline characters in the file, the way `wc -l` counts. */
  readonly fileLines: number;
  readonly measured: ReadonlyArray<Measured>;
  /** The parsed file, for the checks that read comments. */
  readonly source: ts.SourceFile;
}

const LOGICAL = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

const BRANCHING = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.CatchClause,
  ts.SyntaxKind.CaseClause,
]);

const bit = (b: boolean): number => (b ? 1 : 0);

const isAssign = (n: ts.Node): n is ts.BinaryExpression =>
  ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken;

/** Is this array/object literal the target of a destructuring assignment (ESTree: a pattern)? */
const isPattern = (n: ts.Node): boolean => {
  const p = n.parent;
  if (isAssign(p) && p.left === n) return true;
  if ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.initializer === n) return true;
  if (ts.isSpreadElement(p) || ts.isArrayLiteralExpression(p)) return isPattern(p);
  if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) return isPattern(p.parent);
  return false;
};

/** `[a[0] = 1] = xs` and `({ k: a.b = 1 } = o)`: ESLint sees an AssignmentPattern, TS a `=`. */
const isPatternDefault = (n: ts.BinaryExpression): boolean => {
  const p = n.parent;
  if (ts.isArrayLiteralExpression(p)) return isPattern(p);
  return ts.isPropertyAssignment(p) && p.initializer === n && isPattern(p.parent);
};

/** How many decision points `node` itself adds (not its children). */
const increment = (node: ts.Node): number => {
  if (BRANCHING.has(node.kind)) return 1;
  if (ts.isBinaryExpression(node)) {
    return bit(LOGICAL.has(node.operatorToken.kind) || (isAssign(node) && isPatternDefault(node)));
  }
  if (ts.isParameter(node) || ts.isBindingElement(node)) return bit(node.initializer !== undefined);
  if (ts.isShorthandPropertyAssignment(node)) {
    return bit(node.objectAssignmentInitializer !== undefined);
  }
  if (
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node) ||
    ts.isCallExpression(node)
  ) {
    return bit(node.questionDotToken !== undefined);
  }
  return 0;
};

const isFunctionNode = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
  (ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isConstructorDeclaration(node)) &&
  node.body !== undefined;

/** A class field initializer or static block is its own complexity scope in ESLint. */
const isInitializerScope = (node: ts.Node): boolean =>
  ts.isClassStaticBlockDeclaration(node) ||
  (ts.isPropertyDeclaration(node) && node.initializer !== undefined);

const paramCount = (fn: ts.FunctionLikeDeclaration): number =>
  fn.parameters.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === "this")).length;

interface Scope {
  complexity: number;
}

const EXPORT_MODIFIERS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.ExportKeyword,
  ts.SyntaxKind.DefaultKeyword,
  ts.SyntaxKind.DeclareKeyword,
]);

/** The start of a function declaration as ESTree has it: after `export`/`default`/`declare`. */
const declarationStart = (sf: ts.SourceFile, node: ts.FunctionDeclaration): number => {
  const rest = (node.modifiers ?? []).filter((m) => !EXPORT_MODIFIERS.has(m.kind));
  const first = rest[0];
  if (first !== undefined) return first.getStart(sf);
  const keyword = node.getChildren(sf).find((c) => c.kind === ts.SyntaxKind.FunctionKeyword);
  return (keyword ?? node).getStart(sf);
};

/** Where a finding is reported, as ESLint does: the `=>` of an arrow, a field's initializer, else the node start. */
const headStart = (sf: ts.SourceFile, node: ts.Node): number => {
  if (ts.isArrowFunction(node)) return node.equalsGreaterThanToken.getStart(sf);
  if (ts.isFunctionDeclaration(node)) return declarationStart(sf, node);
  if (ts.isPropertyDeclaration(node) && node.initializer !== undefined) {
    return node.initializer.getStart(sf);
  }
  return node.getStart(sf);
};

const measure = (
  sf: ts.SourceFile,
  node: ts.Node,
  params: number | undefined,
  complexity: number,
): Measured => {
  const from = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  const to = sf.getLineAndCharacterOfPosition(node.getEnd());
  const head = sf.getLineAndCharacterOfPosition(headStart(sf, node));
  return {
    line: head.line + 1,
    col: head.character + 1,
    lines: to.line - from.line + 1,
    params,
    complexity,
  };
};

/** Physical lines: newline characters, plus one for a last line without a trailing newline. */
const countLines = (text: string): number => {
  let n = 0;
  for (const ch of text) if (ch === "\n") n += 1;
  return text.length > 0 && !text.endsWith("\n") ? n + 1 : n;
};

/** The first syntax error of a file, through the public transpile API; `undefined` if none. */
const firstSyntaxError = (file: string, text: string): string | undefined => {
  const out = ts.transpileModule(text, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.Latest },
  });
  const d = out.diagnostics?.find((x) => x.category === ts.DiagnosticCategory.Error);
  if (d === undefined) return undefined;
  const at =
    d.file !== undefined && d.start !== undefined
      ? d.file.getLineAndCharacterOfPosition(d.start)
      : undefined;
  const where = at === undefined ? "" : `${String(at.line + 1)}:${String(at.character + 1)} `;
  return `${where}${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
};

/** Parses once and measures every function-like node, class initializer and the file itself. */
export const analyze = (file: string, text: string): Result.Result<FileFacts, string> => {
  const syntax = firstSyntaxError(file, text);
  if (syntax !== undefined) return Result.fail(syntax);
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const measured: Measured[] = [];
  const visit = (node: ts.Node, scope: Scope): void => {
    const fn = isFunctionNode(node);
    if (fn || isInitializerScope(node)) {
      const inner: Scope = { complexity: 1 };
      // Decorators and computed keys are evaluated outside the function, in the enclosing scope.
      ts.forEachChild(node, (c) => {
        visit(c, ts.isDecorator(c) || ts.isComputedPropertyName(c) ? scope : inner);
      });
      measured.push(measure(sf, node, fn ? paramCount(node) : undefined, inner.complexity));
      return;
    }
    scope.complexity += increment(node);
    ts.forEachChild(node, (c) => {
      visit(c, scope);
    });
  };
  visit(sf, { complexity: 1 });
  return Result.succeed({ fileLines: countLines(text), measured, source: sf });
};
