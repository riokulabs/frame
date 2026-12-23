// Refuses settings of the compiler that let a package reach the files of another one without an import that names it.
import { posix } from "node:path";

// What a package's tsconfig.json may hold. Many settings let the compiler find files that no import names, so this is a
// list of what may stand there. A setting that is needed is added here, with a reason, in a pull request of its own.
export const sharedSettings = "tsconfig.base.json";
export const buildList = "packages/tsconfig.json";
const packageKeys = ["extends", "compilerOptions", "include", "references"];
const packageOptions = ["composite", "rootDir", "outDir", "tsBuildInfoFile", "lib", "types"];
const typePackages = ["node"];
// Never in the shared file either, not even for files of the same package: the built code keeps such a name, so nobody who
// installs the package could load it.
const mappings = ["paths", "rootDirs", "typeRoots", "baseUrl"];
// With these, a comment such as @jsxImportSource in a .tsx file imports a package, and the import rules read no comments.
const jsxOptions = ["jsx", "jsxImportSource", "jsxFactory", "jsxFragmentFactory"];
const settingsRule = "(package settings rule)";
const settingsFix =
  "It could lead to another package. Import that package by its name, if the table allows it. " +
  "The list of what may stand here is in scripts/check/imports/package-settings.ts.";

export function checkPackageSettings(folder: string, tsconfig: Record<string, unknown>): string[] {
  const place = `${folder}/tsconfig.json`;
  const needed = { extends: posix.relative(folder, sharedSettings), include: ["src"] };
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

/** Every package takes over the shared settings, so a mapping there would hold in all of them. */
export const checkSharedSettings = (tsconfig: Record<string, unknown>): string[] =>
  checkSettings(
    sharedSettings,
    tsconfig,
    (key) => key === "compilerOptions",
    (option) => ![...mappings, ...jsxOptions].includes(option),
  );

/** What is built: the folder of each package, once. A file there could give a package other settings than its own. */
export function checkBuildList(text: string, folders: string[]): string[] {
  let tsconfig: Record<string, unknown>;
  try {
    tsconfig = JSON.parse(text);
  } catch (error) {
    return [`${buildList}: ${(error as Error).message}. Write plain JSON, without comments (build list rule).`];
  }
  const rule = `(build list rule). ${buildList} holds an empty "files", and the folder of each package once`;
  const needed = folders.map((folder) => posix.relative(posix.dirname(buildList), folder));
  const references = Array.isArray(tsconfig.references) ? tsconfig.references : [];
  const found = references.map((entry) => String(entry?.path));
  const show = (path: string) => `{ "path": "${path}" }`;
  return [
    ...(JSON.stringify(tsconfig.files) === "[]" ? [] : [`${buildList}: "files" must be [] ${rule}.`]),
    ...Object.keys(tsconfig)
      .filter((key) => key !== "files" && key !== "references")
      .map((key) => `${buildList}: remove "${key}" ${rule}.`),
    ...needed
      .filter((path) => !found.includes(path))
      .map((path) => `${buildList}: add ${show(path)} to "references" ${rule}.`),
    ...found
      .filter((path, index) => !needed.includes(path) || found.indexOf(path) !== index)
      .map((path) => `${buildList}: remove ${show(path)} from "references" ${rule}.`),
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
