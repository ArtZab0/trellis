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

const isPattern = (n: ts.Node): boolean => {
  const p = n.parent;

  if (isAssign(p) && p.left === n) return true;

  if ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.initializer === n) return true;

  if (ts.isSpreadElement(p) || ts.isArrayLiteralExpression(p)) return isPattern(p);

  if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) return isPattern(p.parent);

  return false;
};

// WHY: ESLint sees an AssignmentPattern where TypeScript sees a `=`; counting it keeps complexity equal to ESLint's (ADR-0002).
const isPatternDefault = (n: ts.BinaryExpression): boolean => {
  const p = n.parent;

  if (ts.isArrayLiteralExpression(p)) return isPattern(p);

  return ts.isPropertyAssignment(p) && p.initializer === n && isPattern(p.parent);
};

const binaryIncrement = (node: ts.BinaryExpression): number =>
  bit(LOGICAL.has(node.operatorToken.kind) || (isAssign(node) && isPatternDefault(node)));

const isOptionalChainable = (
  node: ts.Node,
): node is ts.PropertyAccessExpression | ts.ElementAccessExpression | ts.CallExpression =>
  ts.isPropertyAccessExpression(node) ||
  ts.isElementAccessExpression(node) ||
  ts.isCallExpression(node);

const defaultIncrement = (node: ts.Node): number => {
  if (ts.isParameter(node) || ts.isBindingElement(node)) return bit(node.initializer !== undefined);

  if (ts.isShorthandPropertyAssignment(node)) {
    return bit(node.objectAssignmentInitializer !== undefined);
  }

  return isOptionalChainable(node) ? bit(node.questionDotToken !== undefined) : 0;
};

const increment = (node: ts.Node): number => {
  if (BRANCHING.has(node.kind)) return 1;

  return ts.isBinaryExpression(node) ? binaryIncrement(node) : defaultIncrement(node);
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

const declarationStart = (sf: ts.SourceFile, node: ts.FunctionDeclaration): number => {
  const rest = (node.modifiers ?? []).filter((m) => !EXPORT_MODIFIERS.has(m.kind));
  const first = rest[0];

  if (first !== undefined) return first.getStart(sf);
  const keyword = node.getChildren(sf).find((c) => c.kind === ts.SyntaxKind.FunctionKeyword);

  return (keyword ?? node).getStart(sf);
};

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

const countLines = (text: string): number => {
  const n = text.split("\n").length - 1;

  return text.length > 0 && !text.endsWith("\n") ? n + 1 : n;
};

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
      ts.forEachChild(node, (c) => {
        // WHY: decorators and computed keys run in the enclosing scope, as in ESLint's complexity rule (ADR-0002).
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
