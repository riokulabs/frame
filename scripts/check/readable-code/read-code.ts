// Finds in code what makes it hard to read: private words, references to design documents, and spreads that do nothing.
import { type Node, type SourceFile, SyntaxKind } from "typescript/unstable/ast";
import {
  isArrayLiteralExpression,
  isAsExpression,
  isBindingElement,
  isCallExpression,
  isExportDeclaration,
  isExportSpecifier,
  isIdentifier,
  isImportSpecifier,
  isMetaProperty,
  isNamedExports,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isVariableStatement,
} from "typescript/unstable/ast/is";

/** What a package can still have to clean. For complicated functions there is a number instead. */
export const ruleNames = ["words", "unique names", "references", "spreads"] as const;
export type RuleName = (typeof ruleNames)[number];

export interface ReadabilityProblem {
  /** "ignores" has no list of packages that may still have it. */
  rule: RuleName | "ignores";
  file: string;
  line: number;
  message: string;
}

export interface ExportedPlace {
  file: string;
  line: number;
  name: string;
}

export type CodeFinding = { problem: ReadabilityProblem } | { exported: ExportedPlace };

/** Each one as the words that a name in camel case is made of. */
const privateWords = ["door", "bearers", "sight", "cut", "told", "behind", "asking", "too much"];

/** `cutLine` has the word "cut", and `shortcut` has not. */
function privateWordIn(name: string): string | undefined {
  const words = name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/gu) ?? [];
  const spaced = ` ${words.join(" ").toLowerCase()} `;
  return privateWords.find((word) => spaced.includes(` ${word} `));
}

/** RFCs of the internet have at least four digits today, and ours are written with zeros in front. */
const designReference = /\bRFCs?\s+(?:0\d*|\d{1,3})\b|\brules?\s+\d+|\bS-\d{3}(?:\.\d+)?\b/iu;

const lineAt = (source: SourceFile, position: number) => source.getLineAndCharacterOfPosition(position).line + 1;

/** Only where a name is made. Where it is used, it can be a name of somebody else. */
function declaredName(node: Node): string | undefined {
  if (
    !("name" in node) ||
    isPropertyAccessExpression(node) ||
    isMetaProperty(node) ||
    isShorthandPropertyAssignment(node)
  ) {
    return undefined;
  }
  const isPassedOn = isBindingElement(node) || isImportSpecifier(node) || isExportSpecifier(node);
  if (isPassedOn && node.propertyName === undefined) {
    return undefined;
  }
  const name = node.name as Node | undefined;
  return name !== undefined && (isIdentifier(name) || isPrivateIdentifier(name)) ? name.text : undefined;
}

function withoutWrapping(node: Node): Node {
  return isParenthesizedExpression(node) || isAsExpression(node) || isSatisfiesExpression(node)
    ? withoutWrapping(node.expression)
    : node;
}

/** `...{ a }` and `...[a]` give what `a` alone gives. */
function isEmptySpread(node: Node): boolean {
  if (!isSpreadAssignment(node) && !isSpreadElement(node)) {
    return false;
  }
  const spread = withoutWrapping(node.expression);
  return isObjectLiteralExpression(spread) || isArrayLiteralExpression(spread);
}

const testFunctions = new Set(["test", "it", "describe", "suite"]);

/** The first argument of `test`, `test.skip`, `context.test` and the like. */
function testTitle(node: Node): Node | undefined {
  if (!isCallExpression(node)) {
    return undefined;
  }
  const called = node.expression;
  const names = isPropertyAccessExpression(called) ? [called.expression, called.name] : [called];
  return names.some((name) => isIdentifier(name) && testFunctions.has(name.text)) ? node.arguments[0] : undefined;
}

const textKinds = new Set([
  SyntaxKind.StringLiteral,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.TemplateHead,
  SyntaxKind.TemplateMiddle,
  SyntaxKind.TemplateTail,
  SyntaxKind.RegularExpressionLiteral,
  SyntaxKind.JsxText,
]);

interface Comment {
  text: string;
  start: number;
}

/** `texts` are the places of all strings, templates and regular expressions. Outside of them, `//` is a comment. */
function commentsIn(code: string, texts: readonly { start: number; end: number }[]): Comment[] {
  const comments: Comment[] = [];
  let from = 0;
  for (const { start, end } of [...texts, { start: code.length, end: code.length }]) {
    for (const { 0: text, index } of code.slice(from, start).matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\//gu)) {
      comments.push({ text, start: from + index });
    }
    from = end;
  }
  return comments;
}

const limitRules = [
  "lint/complexity/noExcessiveCognitiveComplexity",
  "lint/complexity/noExcessiveLinesPerFunction",
  "lint/style/noExcessiveLinesPerFile",
];

/**
 * Anywhere in the comment, because the linter obeys more forms than one would think, also a line in the middle. A part of
 * a rule, such as `lint` alone, switches off everything below it.
 */
function switchesOffLimits(comment: string): boolean {
  return [...comment.matchAll(/biome-ignore(?:-\w+)?\s([^:]+)/gu)]
    .flatMap(([, switchedOff = ""]) => switchedOff.split(/[\s,*]+/u))
    .map((rule) => rule.replace(/\(.*$/u, ""))
    .some((rule) => rule !== "" && limitRules.some((limit) => limit === rule || limit.startsWith(`${rule}/`)));
}

function commentProblems(file: string, line: number, text: string): ReadabilityProblem[] {
  const [reference] = designReference.exec(text) ?? [];
  const problems: ReadabilityProblem[] = [];
  if (reference !== undefined) {
    const message = `a comment says "${reference}". Give the reason in words instead.`;
    problems.push({ rule: "references", file, line, message });
  }
  if (switchesOffLimits(text)) {
    const message = "this comment switches off a limit for the code. Remove it, and split the function instead.";
    problems.push({ rule: "ignores", file, line, message });
  }
  return problems;
}

/** The names that a statement itself declares and exports. What it passes on from another file is not among them. */
function exportedNames(statement: Node, imported: ReadonlySet<string>): string[] {
  if (isExportDeclaration(statement)) {
    const { exportClause, moduleSpecifier } = statement;
    return moduleSpecifier === undefined && exportClause !== undefined && isNamedExports(exportClause)
      ? exportClause.elements
          .filter((item) => !imported.has((item.propertyName ?? item.name).text))
          .map(({ name }) => name.text)
      : [];
  }
  const modifiers = "modifiers" in statement ? ((statement.modifiers as readonly Node[] | undefined) ?? []) : [];
  const has = (kind: SyntaxKind) => modifiers.some((modifier) => modifier.kind === kind);
  if (!has(SyntaxKind.ExportKeyword) || has(SyntaxKind.DefaultKeyword)) {
    return [];
  }
  if (!isVariableStatement(statement)) {
    const name = declaredName(statement);
    return name === undefined ? [] : [name];
  }
  const names: string[] = [];
  const visit = (node: Node) => {
    if (isIdentifier(node)) {
      names.push(node.text);
    } else if (isBindingElement(node)) {
      visit(node.name as Node);
    } else {
      node.forEachChild(visit);
    }
  };
  for (const { name } of statement.declarationList.declarations) {
    visit(name);
  }
  return names;
}

/** What is wrong with this node alone, and where in it. */
function* nodeProblems(node: Node, source: SourceFile): Generator<{ rule: RuleName; at: Node; message: string }> {
  const name = declaredName(node);
  const word = name === undefined ? undefined : privateWordIn(name);
  if (word !== undefined) {
    const message = `the name "${name}" has the private word "${word}". Say what it is with a word of the trade.`;
    yield { rule: "words", at: node, message };
  }
  if (isEmptySpread(node)) {
    yield {
      rule: "spreads",
      at: node,
      message: "this spread does nothing. Write what is inside it without the spread.",
    };
  }
  const title = testTitle(node);
  const [reference] = designReference.exec(title?.getText(source) ?? "") ?? [];
  if (title !== undefined && reference !== undefined) {
    const message = `the title of a test says "${reference}". Say what the code does instead.`;
    yield { rule: "references", at: title, message };
  }
}

export function findingsIn(file: string, source: SourceFile): CodeFinding[] {
  const problems: ReadabilityProblem[] = [];
  const texts: { start: number; end: number }[] = [];
  const imported = new Set<string>();
  const visit = (node: Node) => {
    if (textKinds.has(node.kind)) {
      texts.push({ start: node.getStart(source), end: node.end });
    }
    if (isImportSpecifier(node)) {
      imported.add(node.name.text);
    }
    for (const { rule, at, message } of nodeProblems(node, source)) {
      problems.push({ rule, file, line: lineAt(source, at.getStart(source)), message });
    }
    node.forEachChild(visit);
  };
  visit(source);

  const comments = commentsIn(source.text, texts);
  const exported = source.statements.flatMap((statement) => {
    const line = lineAt(source, statement.getStart(source));
    return exportedNames(statement, imported).map((name) => ({ exported: { file, line, name } }));
  });
  return [
    ...problems.map((problem) => ({ problem })),
    ...comments.flatMap(({ text, start }) =>
      commentProblems(file, lineAt(source, start), text).map((problem) => ({ problem })),
    ),
    ...exported,
  ];
}
