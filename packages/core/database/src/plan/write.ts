// Puts a migration on the disk, whole or not at all (RFC 18 rules 3 and 7).
import { randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { safeValue, writeJson } from "@unpublished/contracts";
import type { Migration } from "./migration.ts";

/** Without `.json`, as in a history. */
export const unfinishedName = "next";
const pathOf = (folder: string, name: string) => join(folder, "migrations", `${name}.json`);

/** Gives what a reader of the file gets. Throws if the file cannot be written, and then the old one stands as it was. */
export async function writeMigration(folder: string, name: string, migration: Migration): Promise<Migration> {
  refuseWhatJsonCannotHold(migration);
  const { format, after, changes, adopted, packages, model, hidden, hiddenFields, hash, code } = migration;
  const parts = Object.entries({ format, after, changes, adopted, packages, model, hidden, hiddenFields, hash, code });
  const text = writeJson(new Map(parts.filter(([, part]) => part !== undefined)));
  await replace(pathOf(folder, name), text);
  return JSON.parse(text);
}

/** Also its types, which were written from it. The code of a person stays. */
export async function removeUnfinished(folder: string): Promise<void> {
  await rm(typesOf(folder, unfinishedName), { force: true });
  await rm(pathOf(folder, unfinishedName), { force: true });
}

const codeOf = (folder: string, name: string) => join(folder, "migrations", `${name}.ts`);
const typesOf = (folder: string, name: string) => join(folder, "migrations", `${name}.types.ts`);

/** The code as it stands beside the finished migration: it imports its types under their new name. */
export const codeFor = (name: string, text: string): string =>
  text.replace(/(["'])\.\/next\.types\.ts\1/gu, `$1./${name}.types.ts$1`);

/** Gives the code of the plan, and its types, the name of the finished migration. */
export async function renameCode(folder: string, name: string, text: string): Promise<void> {
  await replace(codeOf(folder, name), codeFor(name, text));
  const types = await readFile(typesOf(folder, unfinishedName), "utf8").catch(ifMissing);
  if (types !== undefined) {
    await replace(typesOf(folder, name), types);
  }
  await rm(codeOf(folder, unfinishedName), { force: true });
}

export const writeUnfinishedTypes = (folder: string, text: string): Promise<void> =>
  replace(typesOf(folder, unfinishedName), text);

/** Gives `false` if there is code already: that of a person is never written over. */
export async function beginCode(folder: string, text: string): Promise<boolean> {
  const path = codeOf(folder, unfinishedName);
  const isThere = await lstat(path).then(() => true, ifMissing);
  if (isThere === undefined) {
    await replace(path, text);
  }
  return isThere === undefined;
}

function ifMissing(error: NodeJS.ErrnoException): undefined {
  if (error.code !== "ENOENT") {
    throw error;
  }
}

/** Such a value is a mistake in the code that made it. A file with it could not be read again as it was. */
function refuseWhatJsonCannotHold(migration: Migration): void {
  JSON.stringify(migration, (key, value) => {
    if (value === undefined || (typeof value === "number" && !Number.isFinite(value))) {
      throw new TypeError(`A migration cannot hold ${value}. It stands at ${safeValue(key)}.`);
    }
    return value;
  });
}

async function replace(path: string, text: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  const unfinished = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(unfinished, text, { flag: "wx", flush: true });
    await rename(unfinished, path);
  } catch (error) {
    await rm(unfinished, { force: true }).catch(() => undefined); // The first error is the one to report.
    throw error;
  }
}
