// Reads every import and what each package lists, and refuses what the table in import-table.ts does not allow.
import { posix } from "node:path";
import { type Package, packageOf, packagesOf } from "../packages.ts";
import type { Result } from "../result.ts";
import { type Import, readImports, relativeTarget } from "../source.ts";
import { checkComparison, checkComparisonImport, checkReach, inComparison } from "./comparison.ts";
import { forbidden, hasTable, mayImport, mayList, table, tablePlace } from "./import-table.ts";
import { checkReachOfExamples, inExamples } from "./in-examples.ts";
import { checkReachOfServers, checkServerTests } from "./in-servers.ts";
import { checkCommonJsFiles, checkLoader, checkType, isCommonJs } from "./module-loader.ts";
import { checkPackageSettings, checkSharedSettings, sharedSettings } from "./package-settings.ts";

// The files that may load a package whose name is known only while the code runs. Every other rule holds for them too.
// Such a file must not hand on a way to load any name. No check sees that, so whoever reviews it has to look.
export const computedImports = [
  // Loads the code of a migration in a closed process: two files, whose addresses the run gives it at the start (RFC 76).
  "packages/core/database/src/run/by-code/code-child.ts",
  "packages/core/kernel/src/load/load-plugins.ts", // Loads the code of the plugins that an app enables (RFC 9).
];

// "1.2.3", "^1.2", ">=1 <2", "1.x || 2.0.0-beta.1". Anything else, such as a path or an address, can name another package.
const oneVersion = String.raw`(?:[~^]|[<>]=?|=)?(?:\d+|[xX*])(?:\.(?:\d+|[xX*])){0,2}(?:-[\w.-]+)?(?:\+[\w.-]+)?`;
const versionRange = new RegExp(String.raw`^${oneVersion}(?:(?: | - | \|\| )${oneVersion})*$`, "u");

const dependencyFields = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;

interface Manifest extends Partial<Record<(typeof dependencyFields)[number], Record<string, string>>> {
  exports?: unknown;
  imports?: unknown;
  type?: unknown;
}

interface Known extends Package {
  manifest: Manifest;
}
/** Our packages, by the name behind the scope. */
type Packages = Map<string, Known>;

/** `files` has the text of each file under its path in the repository. `scope` is the npm scope of our packages. */
export function checkImports(files: Record<string, string>, scope: string): Result {
  const problems: string[] = [];
  const json = (file: string): Record<string, unknown> => {
    try {
      return JSON.parse(files[file] ?? "{}");
    } catch (error) {
      problems.push(`${file}: ${(error as Error).message}. Write plain JSON, without comments.`);
      return {};
    }
  };
  const packages: Packages = new Map();
  for (const item of packagesOf(Object.keys(files))) {
    const same = packages.get(item.name);
    if (same === undefined) {
      packages.set(item.name, { ...item, manifest: json(`${item.folder}/package.json`) });
    } else {
      problems.push(`${item.folder}: ${same.folder} has the same name (import rule). Give one of them another name.`);
    }
  }

  // Every package finds what the root lists.
  problems.push(...checkNames("package.json", json("package.json"), scope));
  problems.push(...checkSharedSettings(json(sharedSettings)));
  for (const item of packages.values()) {
    if (hasTable(item) && table[item.name] === undefined) {
      problems.push(
        `${item.folder}: the import table does not name this package (import rule). Add it with what it may import, ` +
          `in a pull request of its own. ${tablePlace}`,
      );
      continue;
    }
    const tsconfig = json(`${item.folder}/tsconfig.json`);
    problems.push(
      ...checkManifest(item, packages, scope),
      ...checkReferences(item, packages, scope, tsconfig.references),
      ...checkPackageSettings(item.folder, tsconfig),
    );
  }

  // Of the scripts, only what they take from a comparison is of interest here.
  const read = readImports(
    Object.fromEntries(
      Object.entries(files).filter(
        ([file]) =>
          packageOf(file) !== undefined || inTests(file) || inExamples(file) || inComparison(file) || inScripts(file),
      ),
    ),
  );
  const imports = read.filter(({ file }) => !inScripts(file));
  problems.push(...checkCommonJsFiles(files), ...checkComparison(files, json), ...checkServerTests(files, json));
  for (const item of read.filter(({ file }) => !isCommonJs(file))) {
    const problem =
      checkReach(item) ??
      checkReachOfServers(item) ??
      checkReachOfExamples(item, packages, scope) ??
      checkByPlace(item, packages, scope);
    if (problem !== undefined) {
      problems.push(`${item.file}:${item.line}: ${problem}`);
    }
  }
  return { problems, note: `${imports.length} imports in ${packages.size} packages` };
}

function checkManifest(item: Known, packages: Packages, scope: string): string[] {
  const { folder, manifest } = item;
  const place = `${folder}/package.json`;
  const problems = checkType(place, manifest.type);
  if (manifest.imports !== undefined) {
    problems.push(
      `${place}: remove "imports" (import rule). It gives packages other names, which this check cannot follow.`,
    );
  }
  for (const field of dependencyFields) {
    for (const name of ourNames(manifest[field], scope)) {
      if (!mayList(item, packages.get(name), field === "devDependencies")) {
        problems.push(`${place}, ${field}: ${forbidden(item, name)}`);
      }
    }
  }
  return [...problems, ...checkNames(place, manifest, scope)];
}

const ourNames = (dependencies: Record<string, string> | undefined, scope: string) =>
  Object.keys(dependencies ?? {})
    .filter((dependency) => dependency.startsWith(`${scope}/`))
    .map((dependency) => dependency.slice(scope.length + 1));

/** Each dependency must be the package that its key names. */
function checkNames(place: string, manifest: Manifest, scope: string): string[] {
  const problems: string[] = [];
  for (const field of dependencyFields) {
    for (const [dependency, version] of Object.entries(manifest[field] ?? {})) {
      const ours = dependency.startsWith(`${scope}/`);
      if (ours ? version !== "workspace:*" : !versionRange.test(version)) {
        problems.push(
          `${place}, ${field}: "${dependency}": "${version}" can stand for another package (import rule). ` +
            `Use the package's own name${ours ? ' and "workspace:*"' : ' and a version or a range, such as "^1.2.3"'}.`,
        );
      }
    }
  }
  return problems;
}

function checkReferences(item: Known, packages: Packages, scope: string, references: unknown): string[] {
  const place = `${item.folder}/tsconfig.json`;
  const found = (Array.isArray(references) ? references : []).map((entry) => String(entry?.path));
  const names = hasTable(item) ? (table[item.name] ?? []) : ourNames(item.manifest.dependencies, scope);
  const needed = names.map((name) =>
    posix.relative(item.folder, packages.get(name)?.folder ?? `packages/core/${name}`),
  );
  const reason =
    item.group === "core"
      ? tablePlace
      : `They are the packages of ours in "dependencies" of ${item.folder}/package.json.`;
  return [
    ...needed
      .filter((path) => !found.includes(path))
      .map((path) => `${place}: add { "path": "${path}" } to "references" (reference rule). ${reason}`),
    ...found
      .filter((path, index) => !needed.includes(path) || found.indexOf(path) !== index)
      .map((path) => `${place}: remove { "path": "${path}" } from "references" (reference rule). ${reason}`),
  ];
}

function checkImport(item: Import, packages: Packages, scope: string): string | undefined {
  const { file, from } = item;
  const own = packageOf(file);
  const importer = own === undefined ? undefined : packages.get(own.name);
  if (own === undefined || importer?.folder !== own.folder || (hasTable(own) && table[own.name] === undefined)) {
    return undefined; // Reported once, for the whole package.
  }
  const loader = checkLoader(item);
  if (loader !== undefined) {
    return loader;
  }
  const inTest = file.startsWith(`${own.folder}/test/`);
  if (from === undefined) {
    return computedImports.includes(file)
      ? undefined
      : 'this check cannot follow this import() (plain import rule). Give it nothing but a text: import("..."). If the ' +
          "name is known only while the code runs, add the file to computedImports in scripts/check/imports/imports.ts, in a pull " +
          "request of its own.";
  }
  const target = relativeTarget(file, from);
  if (target !== undefined) {
    if (inTest && inShared(target)) {
      return undefined;
    }
    const other = packageOf(target);
    if (other?.folder === own.folder && !target.includes("/node_modules/")) {
      return file.startsWith(`${own.folder}/src/`) && !target.startsWith(`${own.folder}/src/`)
        ? `"${from}" leaves ${own.folder}/src (relative path rule). Move what src needs into src.`
        : undefined;
    }
    return other !== undefined &&
      other.folder !== own.folder &&
      packages.has(other.name) &&
      !mayImport(own, other, inTest)
      ? forbidden(own, other.name)
      : `"${from}" leaves ${own.folder} (relative path rule). Import another package by its name.`;
  }
  return from.startsWith(`${scope}/`) ? checkOurImport(from, importer, inTest, packages) : undefined;
}

/** `from` is the name of one of our packages, perhaps with a path behind it. */
function checkOurImport(from: string, importer: Known, inTest: boolean, packages: Packages): string | undefined {
  const [scope = "", imported = ""] = from.split("/");
  const other = packages.get(imported);
  const isOwn = imported === importer.name;
  if (other === undefined || (!isOwn && !mayImport(importer, other, inTest))) {
    return forbidden(importer, imported);
  }
  const deep = checkOffered(from, other);
  if (deep !== undefined) {
    return deep;
  }
  const name = `${scope}/${imported}`;
  const { dependencies, devDependencies } = importer.manifest;
  return isOwn || dependencies?.[name] !== undefined || (inTest && devDependencies?.[name] !== undefined)
    ? undefined
    : `${importer.folder}/package.json does not list "${name}" (dependency rule). Add "${name}": "workspace:*" to ` +
        `"dependencies"${inTest ? ' or "devDependencies"' : ""}, then run the install command from the README.`;
}

/** Whether `other` offers the path behind its name in `from`. */
function checkOffered(from: string, other: Known): string | undefined {
  const [scope = "", imported = "", ...rest] = from.split("/");
  const offered = Object.keys((other.manifest.exports ?? {}) as object);
  const names = offered.map((path) => posix.join(scope, imported, path));
  return offered.includes([".", ...rest].join("/"))
    ? undefined
    : `"${from}" is not in the "exports" of ${other.folder}/package.json (deep import rule). ` +
        `Import what the package offers: ${names.join(", ") || "nothing yet"}.`;
}

const inTests = (file: string) => file.startsWith("tests/");
/** Helpers for the tests of every package. */
const inShared = (file: string) => file.startsWith("tests/shared/");
const inScripts = (file: string) => file.startsWith("scripts/");

function checkByPlace(item: Import, packages: Packages, scope: string): string | undefined {
  if (inScripts(item.file)) {
    return undefined;
  }
  if (inShared(item.file)) {
    return checkSharedImport(item);
  }
  if (inComparison(item.file)) {
    return checkComparisonImport(item) ?? checkTestsImport(item, packages, scope);
  }
  return inTests(item.file) || inExamples(item.file)
    ? checkTestsImport(item, packages, scope)
    : checkImport(item, packages, scope);
}

/** Every package can reach these helpers, so through one of them a test could use what its own package may not. */
function checkSharedImport(item: Import): string | undefined {
  const { file, from } = item;
  const loader = checkLoader(item);
  if (loader !== undefined) {
    return loader;
  }
  const target = from === undefined ? undefined : relativeTarget(file, from);
  return from?.startsWith("node:") || (target !== undefined && inShared(target))
    ? undefined
    : "a helper for the tests of all packages imports only modules of Node.js and other files in tests/shared/ " +
        "(shared helper rule). Move what needs more to tests/support/, or into the tests of one package.";
}

/** The tests over several packages, and the examples, use a package in the way that somebody who installs it can. */
function checkTestsImport({ file, from = "" }: Import, packages: Packages, scope: string): string | undefined {
  const target = relativeTarget(file, from);
  if (target !== undefined) {
    return /^(?:packages|apps)\/|(?:^|\/)node_modules\//u.test(target)
      ? `"${from}" goes into a package (relative path rule). Import the package by its name.`
      : undefined;
  }
  const other = from.startsWith(`${scope}/`) ? packages.get(from.split("/")[1] ?? "") : undefined;
  return other === undefined ? undefined : checkOffered(from, other);
}
