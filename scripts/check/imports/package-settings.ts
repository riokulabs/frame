// Refuses settings of the compiler that let a package reach the files of another one without an import that names it.
import { posix } from "node:path";

// What a package's tsconfig.json may hold. Many settings let the compiler find files that no import names, so this is a
// list of what may stand there. A setting that is needed is added here, with a reason, in a pull request of its own.
export const sharedSettings = "tsconfig.base.json";
const packageKeys = ["extends", "compilerOptions", "include", "references"];
const packageOptions = ["composite", "rootDir", "outDir", "tsBuildInfoFile", "lib", "types"];
const typePackages = ["node"];
// Never in the shared file either, not even for files of the same package: the built code keeps such a name, so nobody who
// installs the package could load it.
const mappings = ["paths", "rootDirs", "typeRoots", "baseUrl"];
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
    (option) => !mappings.includes(option),
  );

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
