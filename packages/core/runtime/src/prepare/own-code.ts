// The code of the app itself: the files below `actions/`, `hooks/`, `jobs/`, `access/` and `routes/`.
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  type AccessRule,
  type AppCode,
  type Defined,
  type LoadProblem,
  type RegistryEntry,
  safeValue,
  watchDefinitions,
  watchRules,
} from "@unpublished/contracts";
import { entriesIn, type LoadOptions, loadFiles, shownPath } from "@unpublished/kernel";

interface Export {
  readonly file: string;
  readonly name: string;
  readonly value: unknown;
}
interface Definitions {
  readonly definitions: readonly unknown[];
  /** The file of each definition. */
  readonly places: readonly string[];
  /** The name under which its file exports each definition. */
  readonly exports: readonly string[];
}
/** Its own definitions are the actions. */
export interface OwnCode extends Definitions {
  readonly jobs: Definitions;
  readonly hooks: readonly { readonly place: string; readonly hook: unknown }[];
  /** The exports of the files in `access/`. */
  readonly access: readonly Export[];
  /** Each role, restriction and attribute that was made while the file was loaded, exported or not. */
  readonly made: readonly { readonly file: string; readonly rule: AccessRule }[];
  /** What belongs to a kind of the registry, in whichever folder it stands. */
  readonly entries: readonly RegistryEntry[];
  /** The same for each action, hook, job and route. */
  readonly defined: readonly (Defined & { readonly file: string })[];
  /** All that a file exports, in whichever folder. */
  readonly exported: ReadonlySet<unknown>;
}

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

const ruleKinds: readonly unknown[] = ["role", "restriction", "attribute"];
/** What `defineRole` and the others give. Elsewhere it would be read as an action, a hook or a job, with a mistake in every part. */
function isRule(value: unknown): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  try {
    return ruleKinds.includes(Object.getOwnPropertyDescriptor(value, "kind")?.value) && Object.hasOwn(value, "written");
  } catch {
    return false; // A proxy. Whoever reads the actions or hooks says what is wrong.
  }
}

/** One problem for a file of another folder with a rule in it, however many it has. */
function misplacedRules(file: string, exports: readonly Export[]): LoadProblem[] {
  if (file.startsWith("access/") || !exports.some(({ value }) => isRule(value))) {
    return [];
  }
  const [folder = ""] = file.split("/");
  const what = folder.slice(0, -1);
  const message = `${shownPath(file)} exports a role, a restriction or an attribute, and no ${what}.`;
  return [problem("app.unexpected_file", file, message, "move that to a file in access/.")];
}

/** Only what belongs to a kind of the registry can stand in `routes/`. The rest would have no effect there. */
function withoutEffect(others: readonly Export[]): LoadProblem[] {
  const files = new Set(
    others.flatMap(({ file, value }) => (file.startsWith("routes/") && !isRule(value) ? file : [])),
  );
  return [...files].map((file) => {
    const names = others.flatMap((one) => (one.file === file && !isRule(one.value) ? one.name : []));
    const message = `${shownPath(file)} exports ${names.map(safeValue).join(", ")}, and that is no route.`;
    const fix =
      "write it with route(...), or move it: actions belong in actions/, and code that files share outside of routes/.";
    return problem("app.unexpected_file", file, message, fix);
  });
}

/** The step `code`. `folder` is the full path of the folder of the app. `onLoad` is called before each file runs. */
export async function readOwnCode(
  folder: string,
  kinds: readonly { readonly kind: string }[],
  onLoad?: LoadOptions["onLoad"],
): Promise<{ ok: true; code: OwnCode } | { ok: false; problems: readonly LoadProblem[] }> {
  const problems = await checkUnsupported(folder);
  const files: string[] = [];
  for (const name of ["actions", "hooks", "jobs", "access", "routes"]) {
    const found = await findFiles(folder, name);
    problems.push(...found.problems);
    files.push(...found.files);
  }
  const exports: Export[] = [];
  const made: OwnCode["made"][number][] = [];
  const defined: OwnCode["defined"][number][] = [];
  // Also after a problem, so that one run gives them all. Watched in each folder: any file can import one of `access/`.
  for (const file of files) {
    onLoad?.({ file });
    const [stop, stopDefinitions] = [watchRules(), watchDefinitions()];
    const loaded = await loadFiles(folder, [file]);
    made.push(...stop().map((rule) => ({ file, rule })));
    defined.push(...stopDefinitions().map((one) => ({ ...one, file })));
    problems.push(...(loaded.ok ? [] : loaded.problems));
    exports.push(...(loaded.ok ? loaded.exports : []));
    problems.push(...(loaded.ok ? misplacedRules(file, loaded.exports) : []));
  }
  const { entries, others } = entriesIn(kinds, "app", exports);
  problems.push(...withoutEffect(others));
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const from = (name: string) => others.filter(({ file }) => file.startsWith(`${name}/`));
  const definitionsIn = (name: string): Definitions => ({
    definitions: from(name).map(({ value }) => value),
    places: from(name).map(({ file }) => file),
    exports: from(name).map((one) => one.name),
  });
  const code = {
    ...definitionsIn("actions"),
    jobs: definitionsIn("jobs"),
    hooks: from("hooks").map(({ file, value }) => ({ place: file, hook: value })),
    ...{ access: from("access"), made, defined, entries },
    exported: new Set(exports.map(({ value }) => value)),
  };
  return { ok: true, code };
}
