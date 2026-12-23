// The code of the app itself: the actions in the files below `actions/` (RFC 20 rules 11, 14 and 15).
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { LoadProblem } from "@unpublished/contracts";
import { loadFiles } from "@unpublished/kernel";

export interface OwnCode {
  readonly definitions: readonly unknown[];
  /** The file of each definition. */
  readonly places: readonly string[];
}

const isCode = (name: string) => /\.(?:ts|js|mjs)$/u.test(name) && !name.endsWith(".d.ts");

/** Paths from the folder of the app. It follows no link. */
async function filesBelow(folder: string, path: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(join(folder, path), { withFileTypes: true })) {
    const file = `${path}/${entry.name}`;
    if (entry.name.startsWith(".")) {
      continue;
    }
    if (entry.isDirectory()) {
      files.push(...(await filesBelow(folder, file)));
    } else if (entry.isFile() && isCode(entry.name)) {
      files.push(file);
    }
  }
  return files;
}

async function findFiles(folder: string): Promise<{ files: string[] } | { problem: LoadProblem }> {
  try {
    if ((await lstat(join(folder, "actions"))).isDirectory()) {
      return { files: await filesBelow(folder, "actions") };
    }
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT") {
      return { files: [] };
    }
    const message = `actions cannot be read (${code}).`;
    return {
      problem: { ...{ code: "app.load_failed", plugins: [] }, message, where: ["actions"], fix: "allow reading it." },
    };
  }
  const message = "actions is a link or a file. It has to be a folder.";
  const fix = "put a folder in its place.";
  return { problem: { ...{ code: "app.unexpected_file", plugins: [], message, where: ["actions"], fix } } };
}

/** The step `code`. `folder` is the full path of the folder of the app. */
export async function readOwnCode(
  folder: string,
): Promise<{ ok: true; code: OwnCode } | { ok: false; problems: readonly LoadProblem[] }> {
  const found = await findFiles(folder);
  if ("problem" in found) {
    return { ok: false, problems: [found.problem] };
  }
  const loaded = await loadFiles(folder, found.files.sort());
  if (!loaded.ok) {
    return loaded;
  }
  const definitions = loaded.exports.map(({ value }) => value);
  return { ok: true, code: { definitions, places: loaded.exports.map(({ file }) => file) } };
}
