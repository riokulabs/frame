// Reads what code files import, with the parser of the compiler, so comments and strings cannot mislead it.
import { type ModuleExportName, type Node, type SourceFile, SyntaxKind } from "typescript/unstable/ast";
import {
  isAwaitExpression,
  isCallExpression,
  isExportDeclaration,
  isImportDeclaration,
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
  /** The text between the quotes. */
  from: string;
  /** The names of the values that it takes: "default" for the default, "*" for everything. Types are left out. */
  takes: string[];
}

const valueNames = (
  items: readonly { isTypeOnly: boolean; propertyName?: ModuleExportName; name: ModuleExportName }[],
) => items.filter((item) => !item.isTypeOnly).map((item) => (item.propertyName ?? item.name).text);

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
      return item.dotDotDotToken === undefined && key !== undefined && "text" in key ? String(key.text) : "*";
    });
  }
  return ["*"];
}

function importsOf(file: string, source: SourceFile): Import[] {
  const at = (position: number) => source.getLineAndCharacterOfPosition(position).line + 1;
  return [
    ...[...source.imports, ...source.moduleAugmentations].filter(isStringLiteralLikeNode).map((node) => ({
      file,
      line: at(node.end),
      from: node.text,
      takes: takenBy(node),
    })),
    ...source.referencedFiles.map(({ pos, fileName }) => ({ file, line: at(pos), from: `./${fileName}`, takes: [] })),
    ...source.typeReferenceDirectives.map(({ pos, fileName }) => ({ file, line: at(pos), from: fileName, takes: [] })),
  ];
}

/** `files` has the text of each file under its path in the repository. Files that are not code are passed over. */
export function readImports(files: Record<string, string>): Import[] {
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
      return importsOf(name, source);
    });
  } finally {
    api.close();
  }
}
