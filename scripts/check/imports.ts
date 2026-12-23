// Which core package may import which. The same table decides the dependencies in package.json and the references in
// tsconfig.json, so that the build order always fits.
import { posix } from "node:path";
import type { Result } from "./result.ts";
import { type Import, readImports } from "./source.ts";

const table: Record<string, string[]> = {
  contracts: [],
  conditions: ["contracts"],
  schema: ["contracts", "conditions"],
  kernel: ["contracts"],
  database: ["contracts", "conditions", "schema"],
  access: ["contracts", "conditions", "schema"],
  data: ["contracts", "conditions", "schema", "database", "access"],
  actions: ["contracts", "conditions", "schema", "access", "data"],
  jobs: ["contracts", "database", "data", "actions"],
  "control-plane": ["contracts", "schema", "data", "actions"],
  http: ["contracts", "kernel"],
  runtime: [
    "contracts",
    "conditions",
    "schema",
    "kernel",
    "database",
    "access",
    "data",
    "actions",
    "jobs",
    "control-plane",
    "http",
  ],
};
const tablePlace = "The table is in scripts/check/imports.ts.";

// The files that may load a package whose name is known only while the code runs, such as one that loads plugins.
const computedImports: string[] = [];

// "1.2.3", "^1.2", ">=1 <2", "1.x || 2.0.0-beta.1". Anything else, such as a path or an address, can name another package.
const oneVersion = String.raw`(?:[~^]|[<>]=?|=)?(?:\d+|[xX*])(?:\.(?:\d+|[xX*])){0,2}(?:-[\w.-]+)?(?:\+[\w.-]+)?`;
const versionRange = new RegExp(String.raw`^${oneVersion}(?:(?: | - | \|\| )${oneVersion})*$`, "u");

// What a package's tsconfig.json may hold. Many settings let the compiler find files that no import names, so this is a
// list of what may stand there. A setting that is needed is added here, with a reason, in a pull request of its own.
const sharedSettings = "tsconfig.base.json";
const packageKeys = ["extends", "compilerOptions", "include", "references"];
const packageOptions = ["composite", "rootDir", "outDir", "tsBuildInfoFile", "lib", "types"];
const typePackages = ["node"];
// Never in the shared file either, not even for files of the same package: the built code keeps such a name, so nobody who
// installs the package could load it. The compiler does not mind capital letters.
const mappings = ["paths", "rootdirs", "typeroots", "baseurl"];
const settingsRule = "(package settings rule)";
const settingsFix =
  "It could lead to another package. Import that package by its name, if the table allows it. " +
  "The list of what may stand here is in scripts/check/imports.ts.";

const dependencyFields = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;

interface Manifest extends Partial<Record<(typeof dependencyFields)[number], Record<string, string>>> {
  exports?: unknown;
  imports?: unknown;
}

const forbidden = (importer: string, imported: string) =>
  `${importer} may not import ${imported} (import rule). It may import: ${table[importer]?.join(", ") || "none of our packages"}. ` +
  `Move the code to a package that may. ${tablePlace}`;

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
  const folders = [...new Set(Object.keys(files).flatMap((file) => /^packages\/([^/]+)\//u.exec(file)?.[1] ?? []))];
  const manifests = new Map(folders.map((name) => [name, json(`packages/${name}/package.json`) as Manifest]));

  // Every package finds what the root lists.
  problems.push(...checkNames("package.json", json("package.json"), scope));
  // Every package takes over the shared settings, so a mapping there would hold in all of them.
  problems.push(
    ...checkSettings(
      sharedSettings,
      json(sharedSettings),
      (key) => key === "compilerOptions",
      (option) => !mappings.includes(option.toLowerCase()),
    ),
  );
  for (const [name, manifest] of manifests) {
    const allowed = table[name];
    if (allowed === undefined) {
      problems.push(
        `packages/${name}: the import table does not name this package (import rule). Add it with what it may import, ` +
          `in a pull request of its own. ${tablePlace}`,
      );
      continue;
    }
    const tsconfig = json(`packages/${name}/tsconfig.json`);
    problems.push(
      ...checkManifest(name, manifest, scope),
      ...checkReferences(name, allowed, tsconfig.references),
      ...checkPackageSettings(`packages/${name}/tsconfig.json`, tsconfig),
    );
  }

  const imports = readImports(
    Object.fromEntries(Object.entries(files).filter(([file]) => /^packages\/[^/]+\//u.test(file))),
  );
  for (const item of imports) {
    const problem = checkImport(item, manifests, scope);
    if (problem !== undefined) {
      problems.push(`${item.file}:${item.line}: ${problem}`);
    }
  }
  return { problems, note: `${imports.length} imports in ${folders.length} packages` };
}

function checkManifest(name: string, manifest: Manifest, scope: string): string[] {
  const place = `packages/${name}/package.json`;
  const problems: string[] = [];
  if (manifest.imports !== undefined) {
    problems.push(
      `${place}: remove "imports" (import rule). It gives packages other names, which this check cannot follow.`,
    );
  }
  const isForbidden = (dependency: string) =>
    dependency.startsWith(`${scope}/`) && !table[name]?.includes(dependency.slice(scope.length + 1));
  for (const field of dependencyFields) {
    for (const dependency of Object.keys(manifest[field] ?? {}).filter(isForbidden)) {
      problems.push(`${place}, ${field}: ${forbidden(name, dependency.slice(scope.length + 1))}`);
    }
  }
  return [...problems, ...checkNames(place, manifest, scope)];
}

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

function checkReferences(name: string, allowed: string[], references: unknown): string[] {
  const place = `packages/${name}/tsconfig.json`;
  const found = (Array.isArray(references) ? references : []).map((entry) => String(entry?.path));
  const needed = allowed.map((other) => `../${other}`);
  return [
    ...needed
      .filter((path) => !found.includes(path))
      .map((path) => `${place}: add { "path": "${path}" } to "references" (reference rule). ${tablePlace}`),
    ...found
      .filter((path, index) => !needed.includes(path) || found.indexOf(path) !== index)
      .map((path) => `${place}: remove { "path": "${path}" } from "references" (reference rule). ${tablePlace}`),
  ];
}

function checkPackageSettings(place: string, tsconfig: Record<string, unknown>): string[] {
  const needed = { extends: `../../${sharedSettings}`, include: ["src"] };
  return [
    ...Object.entries(needed)
      .map(([key, value]) => [key, JSON.stringify(value)] as const)
      .filter(([key, value]) => JSON.stringify(tsconfig[key]) !== value)
      .map(([key, value]) => `${place}: "${key}" must be ${value} ${settingsRule}. ${settingsFix}`),
    ...checkSettings(
      place,
      tsconfig,
      (key) => packageKeys.includes(key),
      (option) => packageOptions.includes(option),
    ),
  ];
}

function checkSettings(
  place: string,
  tsconfig: Record<string, unknown>,
  mayHaveKey: (key: string) => boolean,
  mayHaveOption: (option: string) => boolean,
): string[] {
  const options = (tsconfig.compilerOptions ?? {}) as { types?: string[] };
  const names = [
    ...Object.keys(tsconfig).filter((key) => !mayHaveKey(key)),
    ...Object.keys(options).filter((option) => !mayHaveOption(option)),
  ];
  const types = (options.types ?? []).filter((name) => !typePackages.includes(name));
  return [
    ...names.map((name) => `${place}: remove "${name}" ${settingsRule}. ${settingsFix}`),
    ...types.map((name) => `${place}: remove "${name}" from "types" ${settingsRule}. ${settingsFix}`),
  ];
}

function checkImport({ file, from }: Import, manifests: Map<string, Manifest>, scope: string): string | undefined {
  const importer = file.split("/")[1] ?? "";
  if (table[importer] === undefined) {
    return undefined; // Reported once, for the whole package.
  }
  if (from === undefined) {
    return computedImports.includes(file)
      ? undefined
      : 'this check cannot follow this import() (plain import rule). Give it nothing but a text: import("..."). If the ' +
          "name is known only while the code runs, add the file to computedImports in scripts/check/imports.ts, in a pull " +
          "request of its own.";
  }
  if (/^(?:[./\\]|file:)/iu.test(from)) {
    // As Node.js reads it: "%2e" is a dot too.
    const target = decodeURIComponent(new URL(from, `file:///${file}`).pathname).slice(1);
    const [, folder = ""] = /^packages\/([^/]+)/u.exec(target) ?? [];
    if (folder === importer && !target.includes("/node_modules/")) {
      return undefined;
    }
    return manifests.has(folder) && folder !== importer && !table[importer].includes(folder)
      ? forbidden(importer, folder)
      : `"${from}" leaves ${posix.join("packages", importer)} (relative path rule). Import another package by its name.`;
  }
  if (!from.startsWith(`${scope}/`)) {
    return undefined;
  }
  const [, imported = "", ...rest] = from.split("/");
  if (imported !== importer && !table[importer].includes(imported)) {
    return forbidden(importer, imported);
  }
  const name = `${scope}/${imported}`;
  const offered = Object.keys((manifests.get(imported)?.exports ?? {}) as object);
  if (!offered.includes([".", ...rest].join("/"))) {
    return (
      `"${from}" is not in the "exports" of packages/${imported}/package.json (deep import rule). ` +
      `Import what the package offers: ${offered.map((path) => posix.join(name, path)).join(", ") || "nothing yet"}.`
    );
  }
  const manifest = manifests.get(importer);
  const inTest = file.startsWith(`packages/${importer}/test/`);
  const listed =
    manifest?.dependencies?.[name] !== undefined || (inTest && manifest?.devDependencies?.[name] !== undefined);
  return imported === importer || listed
    ? undefined
    : `packages/${importer}/package.json does not list "${name}" (dependency rule). Add "${name}": "workspace:*" to ` +
        `"dependencies"${inTest ? ' or "devDependencies"' : ""}, then run the install command from the README.`;
}
