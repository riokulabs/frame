// The code of the app itself: the files below `actions/`, `hooks/`, `jobs/`, `access/`, `routes/`, `services/` and
// `features/`.
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  type AppCode,
  type Defined,
  type LoadProblem,
  type RegistryEntry,
  watchDefinitions,
} from "@unpublished/contracts";
import { entriesIn, type LoadOptions, loadFiles, shownPath } from "@unpublished/kernel";

interface Export {
  readonly file: string;
  /** The name under which the file exports it. */
  readonly name: string;
  readonly value: unknown;
}
export interface OwnCode {
  /** What belongs to a kind, in whichever folder it stands. What two files export is there once, with the first of them. */
  readonly entries: readonly (RegistryEntry & {
    readonly exportedAs: string;
    /** It follows from another one, and no file exports it. */
    readonly isDerived?: true;
  })[];
  /** What files export and no `define` function gave. */
  readonly others: readonly Export[];
  /** All that was defined while a file was loaded, exported or not. */
  readonly defined: readonly (Defined & { readonly file: string })[];
}

/** Any file in these folders can hold every kind, and the names only help people. So their order counts for nothing. */
export const folders = ["actions", "hooks", "jobs", "access", "routes", "services", "features"] as const;

const isCode = (name: string) => /\.(?:ts|js|mjs)$/u.test(name) && !name.endsWith(".d.ts");

/** A folder whose files have no effect yet. Somebody could write a restriction there and believe that it holds. */
const unsupported = "collections";

const problem = (code: AppCode, path: string, message: string, fix: string): LoadProblem => ({
  ...{ code, plugins: [], message, where: [shownPath(path)], fix },
});
const unreadable = (path: string, error: unknown) =>
  problem(
    "app.load_failed",
    path,
    `${shownPath(path)} cannot be read (${(error as NodeJS.ErrnoException).code}).`,
    "allow reading it.",
  );

/** Whether a folder stands there, without following a link. Nothing if there is nothing at all. */
async function isFolder(path: string): Promise<boolean | undefined> {
  try {
    return (await lstat(path)).isDirectory();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

async function checkUnsupported(folder: string): Promise<LoadProblem[]> {
  const path = join(folder, unsupported);
  try {
    const found = await isFolder(path);
    if (found === undefined || (found && (await readdir(path)).length === 0)) {
      return [];
    }
  } catch (error) {
    return [unreadable(unsupported, error)];
  }
  const message = `This version of the framework does not read ${unsupported}, so nothing in it has an effect.`;
  return [problem("app.unsupported_folder", unsupported, message, "take it out.")];
}

interface Found {
  /** Paths from the folder of the app. */
  readonly files: string[];
  readonly refused: { readonly path: string; readonly problem: LoadProblem }[];
}

/** What an entry is comes from the folder that holds it, so no link is followed. */
async function lookInto(folder: string, path: string, found: Found): Promise<void> {
  const entries = await readdir(join(folder, path), { withFileTypes: true }).catch((error: unknown) => {
    found.refused.push({ path, problem: unreadable(path, error) });
    return [];
  });
  for (const entry of entries.filter(({ name }) => !name.startsWith("."))) {
    const file = `${path}/${entry.name}`;
    if (entry.isDirectory()) {
      await lookInto(folder, file, found);
    } else if (entry.isFile() && isCode(entry.name)) {
      found.files.push(file);
    } else {
      const message = entry.isSymbolicLink()
        ? `${shownPath(file)} is a link, so nobody loads it.`
        : `${shownPath(file)} is no .ts, .js or .mjs file with code, so nobody loads it.`;
      found.refused.push({
        path: file,
        problem: problem("app.unexpected_file", file, message, `move it out of ${file.split("/")[0]}.`),
      });
    }
  }
}

/** All files with code below this folder of the app, by their path. */
async function findFiles(folder: string, name: string): Promise<{ files: string[]; problems: LoadProblem[] }> {
  const found: Found = { files: [], refused: [] };
  try {
    const isThere = await isFolder(join(folder, name));
    if (isThere === false) {
      const message = `${name} is a link or a file. It has to be a folder.`;
      return {
        files: [],
        problems: [problem("app.unexpected_file", name, message, "put a folder in its place.")],
      };
    }
    if (isThere) {
      await lookInto(folder, name, found);
    }
  } catch (error) {
    return { files: [], problems: [unreadable(name, error)] };
  }
  const refused = found.refused.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { files: found.files.sort(), problems: refused.map((entry) => entry.problem) };
}

/** The step `code`. `folder` is the full path of the folder of the app. `onLoad` is called before each file runs. */
export async function readOwnCode(
  folder: string,
  kinds: readonly { readonly kind: string }[],
  onLoad?: LoadOptions["onLoad"],
): Promise<{ ok: true; code: OwnCode } | { ok: false; problems: readonly LoadProblem[] }> {
  const problems = await checkUnsupported(folder);
  const files: string[] = [];
  for (const name of folders) {
    const found = await findFiles(folder, name);
    problems.push(...found.problems);
    files.push(...found.files);
  }
  const exports: Export[] = [];
  const defined: OwnCode["defined"][number][] = [];
  // Also after a problem, so that one run gives them all.
  for (const file of files) {
    onLoad?.({ file });
    const stop = watchDefinitions();
    const loaded = await loadFiles(folder, [file]);
    defined.push(...stop().map((one) => ({ ...one, file })));
    problems.push(...(loaded.ok ? [] : loaded.problems));
    exports.push(...(loaded.ok ? loaded.exports : []));
  }
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const { entries, others } = entriesIn(kinds, "app", exports);
  const nameOf = new Map(exports.toReversed().map(({ value, name }) => [value, name]));
  const named = entries.map((entry) => ({ ...entry, exportedAs: nameOf.get(entry.definition) ?? "" }));
  return { ok: true, code: { entries: named, others, defined } };
}
