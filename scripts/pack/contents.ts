// Compares what is in a packed package with what may be in it. Whatever is published once stays public.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { root, type Source } from "./sources.ts";

/** A part that several files share has a name that changes with its content. */
const withoutHash = (file: string) => file.replace(/-[A-Z0-9]{8}(?=\.js(?:\.map)?$)/u, "-*");
/** Whose type file the compiler makes. A `.d.ts` of ours is only read. */
const typesOf = (file: string) =>
  file.endsWith(".d.ts") ? [] : [".d.ts", ".d.ts.map"].map((ending) => file.replace(/\.ts$/u, ending));

/** Each file of ours, and its types. So `contents.json` does not change with every new file of the repository. */
export const filesFrom = ({ files }: Source, below = ""): string[] =>
  files.flatMap((file) => [`src/${below}${file}`, ...typesOf(file).map((one) => `types/${below}${one}`)]);

const list: Readonly<Record<string, readonly string[]>> = JSON.parse(
  readFileSync(join(import.meta.dirname, "contents.json"), "utf8"),
);

/** `found` has the files of the package `name`, and `ours` those that come from the repository. */
export function contentProblems(name: string, found: readonly string[], ours: readonly string[]): string[] {
  const wanted = new Set([...(list[name] ?? []), ...ours]);
  const there = new Set(found.map(withoutHash));
  return [
    ...[...there.difference(wanted)].map((file) => `${name} has the file ${file}, which contents.json does not name.`),
    ...[...wanted.difference(there)].map((file) => `${name} has no file ${file}.`),
  ].sort();
}

/** What may stand in no file: a name that a stranger could take, and a place on the computer that built it. */
export function textProblems(file: string, text: string): string[] {
  return [
    ...(/@unpublished\b/u.test(text) ? [`${file} has a name of the repository: @unpublished.`] : []),
    ...(text.includes(root) || /node_modules\/\.pnpm/u.test(text) ? [`${file} names a folder of this computer.`] : []),
  ];
}

/** Whatever the code imports has to be there: a part of the package, or one that is installed with it. */
export function importProblems(name: string, imports: readonly string[], installed: readonly string[]): string[] {
  return [...new Set(imports)]
    .filter(
      (path) => !path.startsWith("#ours/") && !installed.some((one) => path === one || path.startsWith(`${one}/`)),
    )
    .map((path) => `${name} imports ${path}, and nothing brings it along.`);
}
