// The comparisons with other frameworks, in comparisons/. Their packages are never installed here, so code that needs one stands
// in one folder of each comparison. No type check of `check` reads that folder, and nothing outside of it may import from it.
import { posix } from "node:path";
import { type Import, isCode, relativeTarget } from "../source.ts";
import { checkLoader, checkType } from "./module-loader.ts";
import { sharedSettings } from "./package-settings.ts";

interface Comparison {
  readonly folder: string;
  /** The folder in it whose code needs the packages, and how a message calls them. */
  readonly outside: string;
  readonly needs: string;
  /** Each `tsconfig.json` of that code, and the options that it may set beside the usual ones. */
  readonly settings: Readonly<Record<string, readonly string[]>>;
}
const comparisons: readonly Comparison[] = [
  {
    ...{ folder: "comparisons/payload", outside: "with-payload", needs: "Payload" },
    settings: { "with-payload/tsconfig.json": [] },
  },
  {
    ...{ folder: "comparisons/fastify-and-nestjs", outside: "with-packages", needs: "Fastify or NestJS" },
    settings: {
      "with-packages/fastify/tsconfig.json": [],
      // NestJS reads the types of a constructor through decorators, and its own build writes the code.
      "with-packages/nestjs/tsconfig.json": [
        ...["experimentalDecorators", "emitDecoratorMetadata", "erasableSyntaxOnly", "strictPropertyInitialization"],
        ...["rootDir", "outDir"],
      ],
    },
  },
];
const comparisonOf = (path: string) => comparisons.find(({ folder }) => path.startsWith(`${folder}/`));
const manifestOf = ({ folder }: Comparison) => `${folder}/package.json`;

/** The files of these folders that are no code, and that these checks read. */
export const comparisonSettings = comparisons.flatMap((one) => [
  manifestOf(one),
  ...Object.keys(one.settings).map((file) => `${one.folder}/${file}`),
]);
/** For each folder, which files stand in it, and its package.json. */
export const comparisonFolders = comparisons.map(
  (one) => [(path: string) => comparisonOf(path) === one, manifestOf(one)] as const,
);

export const inComparison = (path: string) => comparisonOf(path) !== undefined;
/** Whether this file may use what is not installed here. Otherwise the folder in which such code stands. */
export function placeForOutside(path: string): string | undefined {
  const { folder, outside } = comparisonOf(path) ?? {};
  return folder === undefined || isWithin(path, `${folder}/${outside}`) ? undefined : `${folder}/${outside}/`;
}
const isWithin = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

const rule = "(comparison rule)";

/** Why this file may not reach what it names. For every file of the repository. */
export function checkReach({ file, from = "" }: Import): string | undefined {
  const target = relativeTarget(file, from);
  if (target === undefined || !/^comparisons(?:\/|$)/u.test(target)) {
    return undefined;
  }
  const own = comparisonOf(file);
  if (own === undefined || !isWithin(target, own.folder)) {
    return `"${from}" goes into a comparison ${rule}. Nothing outside of its folder uses what stands there.`;
  }
  const outside = `${own.folder}/${own.outside}`;
  return isWithin(target, outside) && !isWithin(file, outside)
    ? `"${from}" needs ${own.needs}, which is not installed here ${rule}. Move what both need out of ${own.outside}/.`
    : undefined;
}

/** For a file of a comparison. The rules for `tests/` hold as well. */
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
  return comparisons.flatMap((one) => {
    const { folder, outside, settings } = one;
    const code = Object.keys(files).filter((file) => isWithin(file, folder) && isCode(file));
    const manifest = manifestOf(one);
    const { type } = files[manifest] === undefined ? {} : json(manifest);
    const wanted = Object.entries(settings).filter(([name]) => {
      const file = `${folder}/${name}`;
      return files[file] !== undefined || code.some((path) => isWithin(path, posix.dirname(file)));
    });
    const read = wanted.map(([name]) => posix.dirname(`${folder}/${name}`));
    return [
      ...(code.length === 0 ? [] : checkType(manifest, type)),
      ...code
        .filter((file) => /\.c[jt]sx?$/u.test(file))
        .map((file) => `${file}:1: write a .ts file with imports ${rule}. No check sees what require() loads.`),
      ...code
        .filter((file) => isWithin(file, `${folder}/${outside}`) && !read.some((place) => isWithin(file, place)))
        .map((file) => `${file}:1: no tsconfig.json that is known here covers this file ${rule}.`),
      ...wanted.flatMap(([name, more]) => checkStrict(`${folder}/${name}`, files, json, more)),
    ];
  });
}

// `check` never runs the compiler with such a file, so nobody would see that it is less strict than ours.
const ownOptions = ["lib", "types", "noEmit", "skipLibCheck"];

/** `settingsFile` is the tsconfig.json of a folder that is installed on its own. `more`: options that it may have besides. */
export function checkStrict(
  settingsFile: string,
  files: Readonly<Record<string, string>>,
  json: (file: string) => Record<string, unknown>,
  more: readonly string[] = [],
): string[] {
  const known = [...ownOptions, ...more];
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
      ...options.filter((option) => !known.includes(option)),
    ].map(
      (key) =>
        `${settingsFile}: remove "${key}" ${rule}. The settings are ours, for all files there. ` +
        `Only these options may be added: ${known.join(", ")}.`,
    ),
  ];
}
