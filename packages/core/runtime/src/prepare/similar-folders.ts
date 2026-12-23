// Folders of an app that nobody reads, although their name is close to one that the framework reads (RFC 20 rules 53 and 54).
import { type Dirent, type Stats, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { type LoadProblem, safeText } from "@unpublished/contracts";
import { closestName, quoted } from "@unpublished/kernel";

const ours = ["access", "actions", "hooks", "migrations", "schema"];

const lookAt = (path: string): Stats | undefined => {
  try {
    return statSync(path);
  } catch {
    return undefined; // It is not there, or a link to nothing.
  }
};

/** Our folder that was most likely meant. Undefined also if it is the same one, as on a disk without capital letters. */
function meantBy(folder: string, { name }: Dirent): string | undefined {
  const meant = ours.includes(name) ? undefined : closestName(name.toLowerCase(), ours, 1);
  const found = meant === undefined ? undefined : lookAt(join(folder, name));
  if (meant === undefined || found?.isDirectory() !== true) {
    return undefined;
  }
  const read = lookAt(join(folder, meant));
  return read?.ino === found.ino && read.dev === found.dev ? undefined : meant;
}

/** One warning for each, by name. `folder` is that of the app. */
export async function similarFolders(folder: string): Promise<LoadProblem[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  return entries
    .toSorted((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => {
      const meant = meantBy(folder, entry);
      return meant === undefined ? [] : [warningOf(entry.name, meant)];
    });
}

const warningOf = (name: string, meant: string): LoadProblem => ({
  code: "app.similar_folder",
  plugins: [],
  message: `The framework does not read the folder ${quoted(name)}. Its name is close to "${meant}".`,
  where: [`${safeText(name)}/`],
  fix: `if you mean "${meant}", move the files there. Otherwise choose a name that is less close.`,
});
