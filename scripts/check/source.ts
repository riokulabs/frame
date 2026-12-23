// Reads what code files import, with the parser of the compiler, so comments and strings cannot mislead it.
import { type ModuleExportName, type Node, type SourceFile, SyntaxKind } from "typescript/unstable/ast";
import {
  isAwaitExpression,
  isCallExpression,
  isExportAssignment,
  isExportDeclaration,
  isExternalModuleReference,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isMetaProperty,
  isNamedExports,
  isNamedImports,
  isObjectBindingPattern,
  isStringLiteralLikeNode,
  isVariableDeclaration,
} from "typescript/unstable/ast/is";
import { createVirtualFileSystem } from "typescript/unstable/fs";
import { API } from "typescript/unstable/sync";

export const isCode = (file: string) => /\.[cm]?[jt]sx?$/u.test(file);

export interface Import {
  file: string;
  line: number;
  /** The text between the quotes, or undefined for an import() that takes anything else than a plain text. */
  from: string | undefined;
  /** The names of the values that it takes: "default" for the default, "*" for everything. Types are left out. */
  takes: string[];
  /** Whether nothing of it is left once the types are removed. `import { type A }` still loads the module. */
  typeOnly: boolean;
}

const valueNames = (
  items: readonly { isTypeOnly: boolean; propertyName?: ModuleExportName; name: ModuleExportName }[],
) => items.filter((item) => !item.isTypeOnly).map((item) => (item.propertyName ?? item.name).text);

function isTypeOnly(specifier: Node): boolean {
  const { parent } = specifier;
  if (isImportDeclaration(parent)) {
    return parent.importClause?.phaseModifier === SyntaxKind.TypeKeyword;
  }
  if (isExportDeclaration(parent)) {
    return parent.isTypeOnly;
  }
  if (isExternalModuleReference(parent)) {
    return isImportEqualsDeclaration(parent.parent) && parent.parent.isTypeOnly;
  }
  // What is left beside import("...") are import("...") as a type, `declare module` and comments with a type.
  return !isCallExpression(parent);
}

function takenBy(specifier: Node): string[] {
  const { parent } = specifier;
  if (isImportDeclaration(parent)) {
    const clause = parent.importClause;
    if (clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword) {
      return [];
    }
    const { name, namedBindings } = clause;
    const names = name === undefined ? [] : ["default"];
    if (namedBindings === undefined) {
      return names;
    }
    return isNamedImports(namedBindings) ? [...names, ...valueNames(namedBindings.elements)] : ["*"];
  }
  if (isExportDeclaration(parent)) {
    const { exportClause, isTypeOnly } = parent;
    if (isTypeOnly) {
      return [];
    }
    return exportClause !== undefined && isNamedExports(exportClause) ? valueNames(exportClause.elements) : ["*"];
  }
  if (!isCallExpression(parent)) {
    // import("...") as a type, or a comment with a type. Only `import x = require("...")` is left, which takes all.
    return parent.kind === SyntaxKind.ExternalModuleReference ? ["*"] : [];
  }
  // const { a, b: c } = await import("...")
  const value = isAwaitExpression(parent.parent) ? parent.parent : parent;
  if (isVariableDeclaration(value.parent) && isObjectBindingPattern(value.parent.name)) {
    return value.parent.name.elements.map((item) => {
      const key = item.propertyName ?? item.name;
      return item.dotDotDotToken === undefined && key !== undefined && "text" in key && typeof key.text === "string"
        ? key.text
        : "*";
    });
  }
  return ["*"];
}

/** The calls of import() that the parser gives no text for, such as `import(name)` and `import("a" as string)`. */
function otherImportCalls(source: SourceFile): Node[] {
  const known = new Set(source.imports.map(({ end }) => end));
  const found: Node[] = [];
  const visit = (node: Node) => {
    // `import.source()` and `import.defer()` are calls too.
    if (
      isCallExpression(node) &&
      (node.expression.kind === SyntaxKind.ImportKeyword || isMetaProperty(node.expression))
    ) {
      const [taken] = node.arguments;
      if (taken === undefined || !known.has(taken.end)) {
        found.push(node);
      }
    }
    node.forEachChild(visit);
  };
  visit(source);
  return found;
}

function importsOf(file: string, source: SourceFile): Import[] {
  const at = (position: number) => source.getLineAndCharacterOfPosition(position).line + 1;
  return [
    ...[...source.imports, ...source.moduleAugmentations].filter(isStringLiteralLikeNode).map((node) => ({
      file,
      line: at(node.end),
      from: node.text,
      takes: takenBy(node),
      typeOnly: isTypeOnly(node),
    })),
    ...otherImportCalls(source).map(({ end }) => ({
      file,
      line: at(end),
      from: undefined,
      takes: ["*"],
      typeOnly: false,
    })),
    ...source.referencedFiles.map(({ pos, fileName }) => ({
      file,
      line: at(pos),
      from: `./${fileName}`,
      takes: [],
      typeOnly: true,
    })),
    ...source.typeReferenceDirectives.map(({ pos, fileName }) => ({
      file,
      line: at(pos),
      from: fileName,
      takes: [],
      typeOnly: true,
    })),
  ];
}

/** What `from` names in `file`, as a path in the repository, or undefined when it is no path. */
export function relativeTarget(file: string, from: string): string | undefined {
  // As Node.js reads it: "%2e" is a dot too.
  return /^(?:[./\\]|file:)/iu.test(from)
    ? decodeURIComponent(new URL(from, `file:///${file}`).pathname).slice(1)
    : undefined;
}

/** Parses every code file in `files`, and collects what `read` finds in each. */
function readCode<Found>(files: Record<string, string>, read: (file: string, source: SourceFile) => Found[]): Found[] {
  const names = Object.keys(files).filter(isCode);
  if (names.length === 0) {
    return [];
  }
  const root = "/repository";
  const config = `${root}/tsconfig.json`;
  // Nothing is looked up or type-checked: each file is only parsed.
  const compilerOptions = { allowJs: true, module: "nodenext", noLib: true, noResolve: true, types: [] };
  const api = new API({
    cwd: root,
    fs: createVirtualFileSystem({
      ...Object.fromEntries(names.map((name) => [`${root}/${name}`, files[name] ?? ""])),
      [config]: JSON.stringify({ compilerOptions, files: names }),
    }),
  });
  try {
    const program = api.updateSnapshot({ openProjects: [config] }).getProject(config)?.program;
    return names.flatMap((name) => {
      const source = program?.getSourceFile(`${root}/${name}`);
      if (source === undefined) {
        throw new Error(`${name}: the compiler cannot read this file, so its imports are unknown.`);
      }
      return read(name, source);
    });
  } finally {
    api.close();
  }
}

/** `files` has the text of each file under its path in the repository. Files that are not code are passed over. */
export const readImports = (files: Record<string, string>): Import[] => readCode(files, importsOf);

/**
 * The statements that do more than pass on names: all but `export { a } from "..."` and the empty `export {}`. In a file
 * that `mayHoldDefault` accepts, a default export and imports are free as well.
 */
export const readOwnCode = (
  files: Record<string, string>,
  mayHoldDefault: (file: string) => boolean,
): Pick<Import, "file" | "line">[] =>
  readCode(files, (file, source) =>
    source.statements.flatMap((node) => {
      const line = source.getLineAndCharacterOfPosition(node.end).line + 1;
      if (!isExportDeclaration(node)) {
        const isFree = mayHoldDefault(file) && (isImportDeclaration(node) || isExportAssignment(node));
        return isFree ? [] : [{ file, line }];
      }
      const { exportClause, moduleSpecifier } = node;
      if (moduleSpecifier !== undefined) {
        // Without a clause it is `export * from`, and what gets out is written nowhere.
        return exportClause === undefined ? [{ file, line }] : [];
      }
      const isEmpty = exportClause !== undefined && isNamedExports(exportClause) && exportClause.elements.length === 0;
      return isEmpty ? [] : [{ file, line }];
    }),
  );
