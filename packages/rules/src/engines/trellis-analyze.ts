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

/** How many decision points `node` itself adds (not its children). */
const increment = (node: ts.Node): number => {
  if (BRANCHING.has(node.kind)) return 1;
  if (ts.isBinaryExpression(node)) return bit(LOGICAL.has(node.operatorToken.kind));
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

const measure = (
  sf: ts.SourceFile,
  node: ts.Node,
  params: number | undefined,
  complexity: number,
): Measured => {
  const from = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  const to = sf.getLineAndCharacterOfPosition(node.getEnd());
  return {
    line: from.line + 1,
    col: from.character + 1,
    lines: to.line - from.line + 1,
    params,
    complexity,
  };
};

const countNewlines = (text: string): number => {
  let n = 0;
  for (const ch of text) if (ch === "\n") n += 1;
  return n;
};

/** Parses once and measures every function-like node, class initializer and the file itself. */
export const analyze = (file: string, text: string): FileFacts => {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const measured: Measured[] = [];
  const visit = (node: ts.Node, scope: Scope): void => {
    const fn = isFunctionNode(node);
    if (fn || isInitializerScope(node)) {
      const inner: Scope = { complexity: 1 };
      ts.forEachChild(node, (c) => {
        visit(c, inner);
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
  return { fileLines: countNewlines(text), measured };
};
