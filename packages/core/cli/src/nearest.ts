// Which app a command is about (RFC 26 rule 3).
import { lstat, realpath, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { shownPath } from "@unpublished/kernel";
import type { CliProblem } from "./answer.ts";

const fileName = "app.config.json";
const root = 0;

/** The folder and all above it, up to the first of the disk. */
export function upwards(folder: string): string[] {
  const above = dirname(folder);
  return above === folder ? [folder] : [folder, ...upwards(above)];
}

/**
 * Those above the app, and those that hold the file if a link leads to another place. Whoever owns one can put something
 * else in its place at any time, also after this look.
 */
export const foldersAbove = (app: string, file: string): string[] =>
  [...new Set([...upwards(dirname(app)), ...upwards(dirname(file))])].filter((path) => path !== app);

/** The number of a user. `undefined`: nobody can say whose it is. */
type Owner = number | undefined;

export const ownerOf = (path: string): Promise<Owner> => partOf(path).then(({ owner }) => owner);

/** A part of the app: its file, the folder that holds it, or a link to one. */
export interface Part {
  readonly owner: Owner;
  /** Whether others than its owner can change it. */
  readonly isOpen: boolean;
}
const others = 0o022;
const partOf = (path: string): Promise<Part> =>
  stat(path).then(
    ({ uid, mode }) => ({ owner: uid, isOpen: (mode & others) !== 0 }),
    () => ({ owner: undefined, isOpen: false }),
  );
/** Linux gives every link the mode 777, and nobody but its owner can change it. */
const linkOf = (path: string): Promise<Part> =>
  lstat(path).then(
    ({ uid }) => ({ owner: uid, isOpen: false }),
    () => ({ owner: undefined, isOpen: false }),
  );

/** What cannot be looked at is there: whoever went on upwards would run another app than the person sees. */
const isThere = (path: string) =>
  lstat(path).then(
    () => true,
    (error: NodeJS.ErrnoException) => error.code !== "ENOENT" && error.code !== "ENOTDIR",
  );

/**
 * The nearest folder with an app, from this one upwards. Another user could put an app above a folder of ours, so that
 * a command there would run their code. So without an app nothing is loaded: one that comes after this look was never
 * looked at. Nothing of the file is read here, and `user` is only another one in tests. Windows has no such numbers.
 */
export async function nearestApp(
  folder: string,
  user = process.getuid?.(),
): Promise<{ ok: true; folder: string } | { ok: false; problem: CliProblem }> {
  for (const found of upwards(folder)) {
    const link = join(found, fileName);
    if (!(await isThere(link))) {
      continue;
    }
    // From here on without links, so that what is loaded is what was looked at.
    const [app, file] = await Promise.all([found, link].map((path) => realpath(path).catch(() => path)));
    if (app === undefined || file === undefined) {
      break;
    }
    const own = await Promise.all([linkOf(link), partOf(file), partOf(app), partOf(dirname(file))]);
    const above = await Promise.all(foldersAbove(app, file).map((path) => ownerOf(path)));
    const whose = whoseIs(user, own, above);
    return whose === "ours" ? { ok: true, folder: app } : { ok: false, problem: refusals[whose](found) };
  }
  return { ok: false, problem: noApp(folder) };
}

/**
 * `own` are the parts of the app, `above` the owners of the folders above it. Root can do everything anyway, and in an
 * image the files mostly belong to root. But where root lets others write, anybody can have put an app.
 */
export function whoseIs(user: Owner, own: readonly Part[], above: readonly Owner[]): "ours" | "foreign" | "unknown" {
  if (user === undefined) {
    return "ours"; // On Windows.
  }
  const notOurs = [
    ...own.filter(({ owner, isOpen }) => owner !== root || isOpen).map(({ owner }) => owner),
    ...above.filter((owner) => owner !== root),
  ].filter((owner) => owner !== user);
  if (notOurs.length === 0) {
    return "ours";
  }
  return notOurs.some((owner) => owner !== undefined) ? "foreign" : "unknown";
}

const noApp = (folder: string): CliProblem => ({
  code: "cli.no_app",
  where: [],
  message: `There is no app in ${shownPath(folder)}, nor in a folder above it.`,
  fix: 'go into the folder of the app, or name it with "--app".',
});

const refusal =
  (message: string, fix: string) =>
  (app: string): CliProblem => ({
    code: "cli.foreign_folder",
    where: [shownPath(join(app, fileName))],
    message,
    fix: `${fix} If you trust it, name the folder with "--app".`,
  });
const refusals = {
  foreign: refusal(
    "This app, its folder or a folder above it belongs to another user of this computer, or to root and others can write there.",
    "look whose it is.",
  ),
  unknown: refusal(
    "Nobody can say who owns this app, its folder or a folder above it.",
    "look whether the file is there, and whether you may read it.",
  ),
};
