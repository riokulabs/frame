// Refuses the ways to load a package that are no import, so that the import rules hold for all that is loaded.
import { packageOf } from "../packages.ts";
import { type Import, processLoaders } from "../source.ts";

// What packages may take from node:module. Everything else, such as createRequire, can load any package without an import.
const moduleNames = ["findPackageJSON", "isBuiltin"];

const commonJs = "In CommonJS, require() can be passed on under any name, so this check cannot see what it loads.";

/** A file that is CommonJS by its name. The others are what "type" in package.json says. */
export const isCommonJs = (file: string) => /\.c[jt]sx?$/u.test(file) && packageOf(file) !== undefined;

export const checkCommonJsFiles = (files: Record<string, string>): string[] =>
  Object.keys(files)
    .filter(isCommonJs)
    .map(
      (file) =>
        `${file}:1: a package holds no CommonJS file (module loader rule). ${commonJs} Write a .ts file with imports.`,
    );

export const checkType = (place: string, type: unknown): string[] =>
  type === "module" ? [] : [`${place}: write "type": "module" (module loader rule). ${commonJs}`];

/** The names that load any package under a name which this check does not see. */
const loadersIn = ({ from = "", takes }: Import) =>
  /^(?:node:)?module$/u.test(from)
    ? takes.filter((name) => !moduleNames.includes(name))
    : takes.filter((name) => /^(?:node:)?process$/u.test(from) && processLoaders.includes(name));

export function checkLoader(item: Import): string | undefined {
  const names = loadersIn(item).map((name) => (name === "*" ? "everything" : name));
  return names.length === 0
    ? undefined
    : `${names.join(", ")} from "${item.from}" can load any package (module loader rule). Import the package by its name. ` +
        `From "node:module", only these may be taken: ${moduleNames.join(", ")}.`;
}
