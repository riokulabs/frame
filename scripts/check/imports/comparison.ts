// The comparison with Payload in comparisons/payload/. Payload is never installed here, so code that needs it stands in
// with-payload/ alone. No type check of `check` reads that folder, and nothing outside of it may import from it.
import { posix } from "node:path";
import { type Import, isCode, relativeTarget } from "../source.ts";
import { checkLoader, checkType } from "./module-loader.ts";
import { sharedSettings } from "./package-settings.ts";

const folder = "comparisons/payload";
export const comparisonManifest = `${folder}/package.json`;
const settingsFile = `${folder}/with-payload/tsconfig.json`;
/** The files of the folder that are no code, and that these checks read. */
export const comparisonSettings = [comparisonManifest, settingsFile];

export const inComparison = (path: string) => path.startsWith(`${folder}/`);
export const mayUsePayload = (path: string) => /^comparisons\/payload\/with-payload(?:\/|$)/u.test(path);

const rule = "(comparison rule)";

/** Why this file may not reach what it names. For every file of the repository. */
export function checkReach({ file, from = "" }: Import): string | undefined {
  const target = relativeTarget(file, from);
  if (target === undefined || !/^comparisons(?:\/|$)/u.test(target)) {
    return undefined;
  }
  if (!inComparison(file)) {
    return `"${from}" goes into a comparison ${rule}. Nothing outside of ${folder}/ uses what stands there.`;
  }
  return mayUsePayload(target) && !mayUsePayload(file)
    ? `"${from}" needs Payload, which is not installed here ${rule}. Move what both need out of with-payload/.`
    : undefined;
}

/** For a file of the folder. The rules for `tests/` hold as well. */
export function checkComparisonImport(item: Import): string | undefined {
  return item.from === undefined
    ? `this check cannot follow this import() ${rule}. Give it nothing but a text: import("...").`
    : checkLoader(item);
}

/** `json` reads one of the files. */
export function checkComparison(
  files: Readonly<Record<string, string>>,
  json: (file: string) => Record<string, unknown>,
): string[] {
  const code = Object.keys(files).filter((file) => inComparison(file) && isCode(file));
  const { type } = files[comparisonManifest] === undefined ? {} : json(comparisonManifest);
  return [
    ...(code.length === 0 ? [] : checkType(comparisonManifest, type)),
    ...code
      .filter((file) => /\.c[jt]sx?$/u.test(file))
      .map((file) => `${file}:1: write a .ts file with imports ${rule}. No check sees what require() loads.`),
    ...(code.some(mayUsePayload) || files[settingsFile] !== undefined ? checkStrict(settingsFile, files, json) : []),
  ];
}

// `check` never runs the compiler with such a file, so nobody would see that it is less strict than ours.
const ownOptions = ["lib", "types", "noEmit", "skipLibCheck"];

/** `settingsFile` is the tsconfig.json of a folder that is installed on its own. */
export function checkStrict(
  settingsFile: string,
  files: Readonly<Record<string, string>>,
  json: (file: string) => Record<string, unknown>,
): string[] {
  if (files[settingsFile] === undefined) {
    return [`${settingsFile} is missing ${rule}. Without it, nobody checks the types of the code there.`];
  }
  const settings = json(settingsFile);
  const base = posix.relative(posix.dirname(settingsFile), sharedSettings);
  const options = Object.keys((settings["compilerOptions"] ?? {}) as object);
  return [
    ...(settings["extends"] === base ? [] : [`${settingsFile}: "extends" must be "${base}" ${rule}.`]),
    ...[
      ...Object.keys(settings).filter((key) => key !== "extends" && key !== "compilerOptions"),
      ...options.filter((option) => !ownOptions.includes(option)),
    ].map(
      (key) =>
        `${settingsFile}: remove "${key}" ${rule}. The settings are ours, for all files there. ` +
        `Only these options may be added: ${ownOptions.join(", ")}.`,
    ),
  ];
}
