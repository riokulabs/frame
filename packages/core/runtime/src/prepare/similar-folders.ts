// Folders of an app that nobody reads, although their name is close to one that the framework reads (RFC 20 rules 53 and 54).
import { type Dirent, type Stats, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { closestName, type LoadProblem, safeText } from "@unpublished/contracts";
import { quoted } from "@unpublished/kernel";
import { folders } from "./own-code.ts";

const ours = [...folders, "migrations", "schema"].sort();

const lookAt = (path: string): Stats | undefined => {
  try {
    return statSync(path);
  } catch {
    return undefined; // It is not there, or a link to nothing.
  }
};

/** Our folder that was most likely meant. Undefined if it is that one, also through a link. */
function meantBy(folder: string, { name }: Dirent, isThere: ReadonlySet<string>): string | undefined {
  const meant = closestName(name.toLowerCase(), ours, 1);
  const found = meant === undefined ? undefined : lookAt(join(folder, name));
  if (meant === undefined || found?.isDirectory() !== true) {
    return undefined;
  }
  if (isOnlyCapitals(name, meant) && !isThere.has(meant)) {
    return meant; // A disk without capitals would give this very folder for ours.
  }
  const read = lookAt(join(folder, meant));
  return read?.ino === found.ino && read.dev === found.dev ? undefined : meant;
}

export interface SimilarFolders {
  /** Only the capital letters differ. So one computer reads the folder and another one does not. */
  readonly problems: readonly LoadProblem[];
  readonly warnings: readonly LoadProblem[];
}

/** Each list by name. `folder` is that of the app. */
export async function similarFolders(folder: string): Promise<SimilarFolders> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const isThere = new Set(entries.map(({ name }) => name));
  const problems: LoadProblem[] = [];
  const warnings: LoadProblem[] = [];
  for (const entry of entries.toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
    const meant = meantBy(folder, entry, isThere);
    if (meant !== undefined && isOnlyCapitals(entry.name, meant)) {
      problems.push(problemOf(entry.name, meant));
    } else if (meant !== undefined) {
      warnings.push(warningOf(entry.name, meant));
    }
  }
  return { problems, warnings };
}

const isOnlyCapitals = (name: string, meant: string) => name.toLowerCase() === meant;

const problemOf = (name: string, meant: string): LoadProblem => ({
  code: "app.similar_folder",
  plugins: [],
  message: `The folder ${quoted(name)} has to be called "${meant}". With other capital letters, some computers read it and others do not.`,
  where: [`${safeText(name)}/`],
  fix: `rename it to "${meant}". If there is a folder "${meant}" already, move the files there.`,
});

const warningOf = (name: string, meant: string): LoadProblem => ({
  code: "app.similar_folder",
  plugins: [],
  message: `The framework does not read the folder ${quoted(name)}. Its name is close to "${meant}".`,
  where: [`${safeText(name)}/`],
  fix: `if you mean "${meant}", move the files there. Otherwise choose a name that is less close.`,
});
