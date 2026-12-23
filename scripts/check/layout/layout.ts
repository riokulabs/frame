// Where files belong inside a package, so that a path says what is in the file and what others may use of it. The rules
// are those of ADR 0002, in docs/decisions/adr/.
import { posix } from "node:path";
import { buildList, checkBuildList } from "../imports/package-settings.ts";
import { groups, type Package, packageOf, packagesOf } from "../packages.ts";
import type { Result } from "../result.ts";
import { readImports, readOwnCode, relativeTarget } from "../source.ts";
import { checkPackageFiles } from "./package-files.ts";

// These names say what kind of code is inside, and not what it is about.
const kinds = new Set([
  ...["types", "interfaces", "constants", "utils", "util", "helpers"],
  ...["common", "shared", "lib", "misc"],
]);

const maximumDepth = 2;

// The packages that may have more than one entry in "exports", each with the decision that allows it.
const moreEntries: Record<string, string> = {};

const stem = (file: string) => posix.basename(file).split(".")[0] ?? "";
const foldersOf = (path: string) => path.split("/").slice(0, -1);

/** The part of the path below `folder`, for each file in it. */
const below = (folder: string, files: string[]) =>
  files.filter((file) => file.startsWith(`${folder}/`)).map((file) => file.slice(folder.length + 1));

const checkNames = (place: string, path: string): string[] =>
  [...new Set([...foldersOf(path), stem(path)])]
    .filter((name) => kinds.has(name))
    .map(
      (name) =>
        `${place}: "${name}" says what kind of code this is, not what it is about (subject rule). ` +
        "Name it after its subject, or move the code to the file that uses it.",
    );

function checkPath(src: string, path: string): string[] {
  const place = `${src}/${path}`;
  const folders = foldersOf(path);
  const problems = checkNames(place, path);
  if (folders.length > maximumDepth) {
    problems.push(`${place}: at most two folders below src/ (depth rule). Move the file up.`);
  }
  if (folders.length > 0 && stem(path) === "index") {
    problems.push(
      `${place}: only src/ itself has an index.ts (index rule). Name it ${folders.at(-1)}.ts, like its folder.`,
    );
  }
  return problems;
}

function checkDoorFiles(src: string, paths: string[]): string[] {
  const folders = new Set(
    paths.flatMap((path) => foldersOf(path).map((_, index, all) => all.slice(0, index + 1).join("/"))),
  );
  const hasDoor = (folder: string) =>
    paths.some((path) => posix.dirname(path) === folder && stem(path) === posix.basename(folder));
  return [...folders]
    .filter((folder) => !hasDoor(folder))
    .map((folder) => {
      const name = posix.basename(folder);
      return (
        `${src}/${folder}: ${name}/${name}.ts is missing (door rule). It holds what the rest of the package may use ` +
        "from this folder."
      );
    });
}

/** The door that an import has to take, or undefined when it may go straight to `target`. Both are paths below src. */
function doorFor(importer: string, target: string): string | undefined {
  const from = foldersOf(importer);
  const to = foldersOf(target);
  const parting = to.findIndex((name, index) => name !== from[index]);
  if (parting === -1) {
    return undefined; // In the same folder, or in one above.
  }
  const name = to[parting] ?? "";
  if (parting === to.length - 1 && stem(target) === name) {
    return undefined;
  }
  const door = [...to.slice(0, parting + 1), `${name}.ts`].join("/");
  const path = posix.relative(posix.dirname(importer), door);
  return path.startsWith(".") ? path : `./${path}`;
}

function checkDoorImports(files: Record<string, string>): string[] {
  const problems: string[] = [];
  for (const { file, line, from } of readImports(files)) {
    const src = `${packageOf(file)?.folder}/src/`;
    const target = from === undefined ? undefined : relativeTarget(file, from);
    if (target?.startsWith(src)) {
      const door = doorFor(file.slice(src.length), target.slice(src.length));
      if (door !== undefined) {
        problems.push(
          `${file}:${line}: "${from}" is an inner file of another folder. Import "${door}", and let it pass on what you ` +
            "need (door rule).",
        );
      }
    }
  }
  return problems;
}

/** The folders of `test/` are those of `src/`. Below fixtures/ and support/, everything is free. */
function checkTestPaths(folder: string, paths: string[], tests: string[]): string[] {
  const known = new Set(paths.map((path) => posix.dirname(path)));
  return tests.flatMap((path) => {
    const folders = foldersOf(path);
    const free = folders.findIndex((name) => name === "fixtures" || name === "support");
    if (free !== -1) {
      return [];
    }
    const place = `${folder}/test/${path}`;
    const problems = checkNames(place, path);
    if (folders.length > 0 && !known.has(folders.join("/"))) {
      problems.push(
        `${place}: there is no folder src/${folders.join("/")}/ (test path rule). A test has the path of the code that it ` +
          "tests. What tests read goes in fixtures/, and code that they share in support/.",
      );
    }
    return problems;
  });
}

/** The files that an entry leads to, under whichever conditions. */
const targetsOf = (entry: unknown): string[] =>
  typeof entry === "object" && entry !== null ? Object.values(entry).flatMap(targetsOf) : [String(entry)];

function checkEntries(folder: string, manifest: string): string[] {
  const place = `${folder}/package.json`;
  const exported = JSON.parse(manifest).exports ?? {};
  const entries = Object.keys(exported);
  const inner = targetsOf(exported["."] ?? {}).filter((target) => !/^\.\/dist\/index\.(?:js|d\.ts)$/u.test(target));
  const more = moreEntries[folder] === undefined ? entries.filter((entry) => entry !== ".") : [];
  return [
    ...(entries.includes(".") ? [] : [`${place}: "exports" needs the entry "." (entry rule).`]),
    ...inner.map(
      (target) =>
        `${place}: the entry "." leads to "${target}" (entry rule). It leads to ./dist/index.js, and its types to ` +
        "./dist/index.d.ts. Pass on what others may use in src/index.ts.",
    ),
    ...more.map(
      (entry) =>
        `${place}: remove "${entry}" from "exports" (entry rule). A package has one entry, src/index.ts. If a decision ` +
        "allows a second one, add the package to moreEntries in scripts/check/layout/layout.ts, in a pull request of its own.",
    ),
  ];
}

function checkParts({ folder, group }: Package, all: string[], paths: string[], tests: string[]): string[] {
  const parts: Record<string, string> = {
    "package.json": "package rule). Copy the one of a package in the same group, or in packages/core/",
    "tsconfig.json": "package rule). Copy the one of a package in the same group, or in packages/core/",
    "src/index.ts": "index rule). It passes on what other packages may use",
    ...(group === "core" ? {} : { "README.md": "package rule). It goes to npm with the package" }),
  };
  const missing = Object.keys(parts).filter((part) => !all.includes(`${folder}/${part}`));
  return [
    ...missing.map((part) => `${folder}: ${part} is missing (${parts[part]}.`),
    ...(tests.length === 0 && (group === "plugins" || paths.some((path) => path !== "index.ts"))
      ? [`${folder}: test/ is missing (package rule). A package with code has tests.`]
      : []),
  ];
}

function checkPackage(item: Package, files: Record<string, string>): string[] {
  const { folder } = item;
  const src = `${folder}/src`;
  const all = Object.keys(files);
  const paths = below(src, all);
  const tests = below(`${folder}/test`, all);
  return [
    ...checkParts(item, all, paths, tests),
    ...paths.flatMap((path) => checkPath(src, path)),
    ...checkDoorFiles(src, paths),
    ...checkTestPaths(folder, paths, tests),
    ...checkEntries(folder, files[`${folder}/package.json`] ?? "{}"),
  ];
}

const isPlugin = (file: string) => packageOf(file)?.group === "plugins";

/** An index.ts names all that it passes on, so that nothing gets out by accident. That of a plugin is the plugin. */
const checkIndexes = (files: Record<string, string>) =>
  readOwnCode(files, isPlugin).map(
    ({ file, line }) =>
      `${file}:${line}: index.ts ${isPlugin(file) ? "holds export default definePlugin({ ... }), its imports, and what it passes on" : "only passes on"}, ` +
      'name by name: export { a } from "./a.ts" (index rule). Code goes in a file of its own.',
  );

/** The files that stand in no package, or the folders that are none. */
const outside = (paths: string[]) =>
  paths
    .filter((path) => path !== buildList && packageOf(path) === undefined)
    .map((path) => {
      const parts = path.split("/");
      const isBesidePackages = parts.length === 3 && groups.some((group) => group === parts[1]);
      return isBesidePackages ? path : parts.slice(0, 2).join("/");
    });

/**
 * `files` has the text of the code, of the settings and of the README.md of each package, under its path. `paths` are
 * those of all files in the repository.
 */
export function checkLayout(files: Record<string, string>, paths: string[]): Result {
  const inPackages = (path: string) => path.startsWith("packages/") || isPlugin(path);
  const all = Object.keys(files).filter(inPackages);
  const packages = packagesOf(all);
  const pick = (matches: (path: string) => boolean) =>
    Object.fromEntries(
      all
        .filter((file) => matches(file.slice(`${packageOf(file)?.folder}/`.length)))
        .map((file) => [file, files[file] ?? ""]),
    );
  return {
    problems: [
      ...[...new Set(outside(paths.filter(inPackages)))].map(
        (place) =>
          `${place}: a package stands in ${groups.map((group) => `packages/${group}/`).join(", ")}, in a folder of its own ` +
          "(group rule). Move it there. CLAUDE.md says what each group is for.",
      ),
      ...checkPackageFiles(paths),
      ...packages.flatMap((item) => checkPackage(item, files)),
      ...(files[buildList] === undefined // Then nothing is built, and that step says so.
        ? []
        : checkBuildList(
            files[buildList],
            packages.map(({ folder }) => folder).filter((folder) => folder.startsWith("packages/")),
          )),
      ...checkIndexes(pick((path) => path === "src/index.ts")),
      ...checkDoorImports(pick((path) => path.startsWith("src/"))),
    ],
    note: `${packages.length} packages`,
  };
}
