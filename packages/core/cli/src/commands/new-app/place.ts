// Where a new app goes: whose folder it is, whether it is empty, and how the files get there (RFC 26 rules 42 and 43).
import { lstat, mkdir, open, readdir, realpath, rmdir, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { shownPath } from "@unpublished/kernel";
import type { CliProblem } from "../../answer.ts";
import { ownerOf, upwards } from "../../nearest.ts";
import type { NewFile } from "./environment.ts";

/** While it is there, `create` has not ended. */
const mark = ".creating";
const root = 0;

const problem = (code: string, folder: string, message: string, fix: string): CliProblem => ({
  ...{ code, where: [shownPath(folder)], message, fix },
});
const codeOf = (error: unknown) => (error instanceof Error && "code" in error ? error.code : undefined);

type Found = { readonly ok: true; readonly folder: string; readonly isThere: boolean };
type Refused = { readonly ok: false; readonly problem: CliProblem };
const refused = (found: CliProblem): Refused => ({ ok: false, problem: found });

const notEmpty = (folder: string) =>
  refused(
    problem(
      "cli.folder_not_empty",
      folder,
      "There is something here already, and a new app needs an empty folder. Nothing was changed.",
      "choose another folder.",
    ),
  );

/** Without links, so that what is looked at is what is written to. */
async function realPlace(folder: string): Promise<Found | Refused> {
  try {
    return { ok: true, folder: await realpath(folder), isThere: true };
  } catch (error) {
    if (codeOf(error) !== "ENOENT") {
      return refused(unusable(folder));
    }
  }
  try {
    return { ok: true, folder: join(await realpath(dirname(folder)), basename(folder)), isThere: false };
  } catch {
    const message = "The folder above it is not there, or you may not look into it.";
    return refused(problem("cli.invalid_value", folder, message, "make that one first, or choose another folder."));
  }
}

const unusable = (folder: string) =>
  problem("cli.invalid_value", folder, "No app can be made here: you may not write here.", "choose another folder.");

/**
 * Whoever owns one of these can put another folder in its place, and the next command would install their packages.
 * Windows has no such numbers.
 */
export function isForeign(
  user: number | undefined,
  own: readonly (number | undefined)[],
  above: readonly (number | undefined)[],
): boolean {
  return (
    user !== undefined && (own.some((owner) => owner !== user) || above.some((one) => one !== user && one !== root))
  );
}

/** Everything that stands there is a plain file or folder that `create` itself writes, and it was stopped. */
async function wasStopped(folder: string, files: readonly NewFile[]): Promise<boolean> {
  const isMarked = await lstat(join(folder, mark)).then(
    (found) => found.isFile(),
    () => false,
  );
  const known = new Set([mark, ...files.map(({ path }) => path)]);
  const folders = new Set(foldersOf(files));
  const isOurs = async (below: string): Promise<boolean> => {
    for (const entry of await readdir(join(folder, below), { withFileTypes: true })) {
      const path = below === "" ? entry.name : `${below}/${entry.name}`;
      const isKnown = entry.isFile() ? known.has(path) : entry.isDirectory() && folders.has(path);
      if (!isKnown || (entry.isDirectory() && !(await isOurs(path)))) {
        return false;
      }
    }
    return true;
  };
  return isMarked && (await isOurs(""));
}

const foldersOf = (files: readonly NewFile[]) => [
  ...new Set(files.map(({ path }) => dirname(path)).filter((path) => path !== ".")),
];

/** Looks at everything first, and changes nothing. */
export async function placeFor(
  folder: string,
  files: readonly NewFile[],
  user = process.getuid?.(),
): Promise<Found | Refused> {
  const place = await realPlace(folder);
  if (!place.ok) {
    return place;
  }
  const above = await Promise.all(upwards(dirname(place.folder)).map(ownerOf));
  if (isForeign(user, place.isThere ? [await ownerOf(place.folder)] : [], above)) {
    const message =
      "This folder or one above it belongs to another user of this computer, who could change the new app.";
    return refused(problem("cli.foreign_folder", folder, message, "choose a folder of your own."));
  }
  if (!place.isThere) {
    return place;
  }
  const entries = await readdir(place.folder).catch((error: unknown) => codeOf(error));
  if (!Array.isArray(entries)) {
    return entries === "ENOTDIR" ? notEmpty(folder) : refused(unusable(folder));
  }
  return entries.length === 0 || (await wasStopped(place.folder, files)) ? place : notEmpty(folder);
}

/** By name, and never a folder with all that it holds. */
async function removeLeft(folder: string, files: readonly NewFile[]): Promise<void> {
  const gone = (error: unknown) => {
    if (codeOf(error) !== "ENOENT") {
      throw error;
    }
  };
  for (const { path } of files) {
    await unlink(join(folder, path)).catch(gone);
  }
  for (const path of foldersOf(files)) {
    await rmdir(join(folder, path)).catch(gone);
  }
}

/** `wx`: it fails if the name is there, so nothing is ever written through a link. Half a file does not stay. */
export async function write(path: string, text: string, mode?: number): Promise<void> {
  const file = await open(path, "wx", mode);
  try {
    if (mode !== undefined) {
      await file.chmod(mode); // Whatever the umask is.
    }
    await file.writeFile(text);
  } catch (error) {
    await unlink(path);
    throw error;
  } finally {
    await file.close();
  }
}

/** Gives a problem if this folder cannot be made or written to. */
export async function writeApp({ folder, isThere }: Found, files: readonly NewFile[]): Promise<CliProblem | undefined> {
  try {
    if (!isThere) {
      await mkdir(folder);
    }
    await write(join(folder, mark), "", 0o600).catch((error: unknown) => {
      if (codeOf(error) !== "EEXIST") {
        throw error;
      }
    });
  } catch (error) {
    if (["EACCES", "EPERM", "EROFS", "EEXIST"].includes(String(codeOf(error)))) {
      return unusable(folder);
    }
    throw error;
  }
  await removeLeft(folder, files);
  for (const path of foldersOf(files)) {
    await mkdir(join(folder, path));
  }
  for (const { path, text, mode } of files) {
    await write(join(folder, path), text, mode);
  }
  await unlink(join(folder, mark));
  return undefined;
}
