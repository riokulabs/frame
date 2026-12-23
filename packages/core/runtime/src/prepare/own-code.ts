// The code of the app itself: the actions in the files below `actions/` (RFC 20 rules 11 to 16 and 18), and the hooks
// in those below `hooks/` (RFC 23 rule 19).
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { AppCode, LoadProblem } from "@unpublished/contracts";
import { loadFiles, shownPath } from "@unpublished/kernel";

export interface OwnCode {
  readonly definitions: readonly unknown[];
  /** The file of each definition. */
  readonly places: readonly string[];
  readonly hooks: readonly { readonly place: string; readonly hook: unknown }[];
}

const isCode = (name: string) => /\.(?:ts|js|mjs)$/u.test(name) && !name.endsWith(".d.ts");

/** Folders whose files have no effect yet. Somebody could write a restriction there and believe that it holds. */
const unsupported = ["access", "collections"];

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

async function checkUnsupported(folder: string, name: string): Promise<LoadProblem[]> {
  const path = join(folder, name);
  try {
    const found = await isFolder(path);
    if (found === undefined || (found && (await readdir(path)).length === 0)) {
      return [];
    }
  } catch (error) {
    return [unreadable(name, error)];
  }
  const message = `This version of the framework does not read ${name}, so nothing in it has an effect.`;
  return [problem("app.unsupported_folder", name, message, "take it out.")];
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

async function findFiles(
  folder: string,
  name: "actions" | "hooks",
): Promise<{ files: string[]; problems: LoadProblem[] }> {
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

/** The step `code`. `folder` is the full path of the folder of the app. */
export async function readOwnCode(
  folder: string,
): Promise<{ ok: true; code: OwnCode } | { ok: false; problems: readonly LoadProblem[] }> {
  const problems: LoadProblem[] = [];
  for (const name of unsupported) {
    problems.push(...(await checkUnsupported(folder, name)));
  }
  const [actions, hooks] = [await findFiles(folder, "actions"), await findFiles(folder, "hooks")];
  problems.push(...actions.problems, ...hooks.problems);
  const loaded = await loadFiles(folder, [...actions.files, ...hooks.files]); // Also after a problem, so that one run gives them all.
  if (!loaded.ok) {
    return { ok: false, problems: [...problems, ...loaded.problems] };
  }
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const isHook = ({ file }: { readonly file: string }) => file.startsWith("hooks/");
  const ofActions = loaded.exports.filter((one) => !isHook(one));
  const code = {
    definitions: ofActions.map(({ value }) => value),
    places: ofActions.map(({ file }) => file),
    hooks: loaded.exports.filter(isHook).map(({ file, value }) => ({ place: file, hook: value })),
  };
  return { ok: true, code };
}
