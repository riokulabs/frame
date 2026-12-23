// Finds the schema files of an app or a plugin, and what does not belong among them (RFC 13 rules 1 to 7).
import type { Dirent, Stats } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { SchemaProblem } from "../problem.ts";
import { shownPath } from "../shown.ts";

/** Paths from the given folder, with "/" between the parts. */
export interface Found {
  files: string[];
  problems: { file: string; problem: SchemaProblem }[];
}

export function unreadable(file: string, error: unknown): SchemaProblem {
  const path = shownPath(file);
  return {
    code: "schema.unreadable_file",
    message: `${path} cannot be read (${(error as NodeJS.ErrnoException).code}).`,
    where: [{ file: path }],
    fix: "allow reading it.",
  };
}

function kindOf(entry: Dirent | Stats): string {
  if (entry.isSymbolicLink()) {
    return "a link";
  }
  if (entry.isFile()) {
    return "a file";
  }
  return entry.isFIFO() ? "a pipe" : "neither a file nor a folder";
}

export function unexpected(file: string, kind: string): SchemaProblem {
  const path = shownPath(file);
  const expected =
    file === "schema" ? "It has to be a folder." : 'Only folders and files that end in ".json" belong here.';
  return {
    code: "schema.unexpected_file",
    message: `${path} is ${kind}. ${expected}`,
    where: [{ file: path }],
    fix: file === "schema" ? "put a folder in its place." : "rename it, or move it out of schema.",
  };
}

/** What an entry is comes from the folder that holds it, so no link is followed and no pipe is opened. */
export async function findFiles(folder: string): Promise<Found> {
  const found: Found = { files: [], problems: [] };
  const lookInto = async (path: string): Promise<void> => {
    let entries: Dirent[];
    try {
      entries = await readdir(join(folder, path), { withFileTypes: true });
    } catch (error) {
      found.problems.push({ file: path, problem: unreadable(path, error) });
      return;
    }
    for (const entry of entries.filter(({ name }) => !name.startsWith("."))) {
      const file = `${path}/${entry.name}`;
      if (entry.isDirectory()) {
        await lookInto(file);
      } else if (entry.isFile() && file.endsWith(".json")) {
        found.files.push(file);
      } else {
        found.problems.push({ file, problem: unexpected(file, kindOf(entry)) });
      }
    }
  };
  try {
    const schema = await lstat(join(folder, "schema"));
    if (schema.isDirectory()) {
      await lookInto("schema");
    } else {
      found.problems.push({ file: "schema", problem: unexpected("schema", kindOf(schema)) });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      found.problems.push({ file: "schema", problem: unreadable("schema", error) });
    }
  }
  return found;
}
