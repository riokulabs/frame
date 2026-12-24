// Puts a migration on the disk, whole or not at all (RFC 18 rules 3 and 7).
import { randomBytes } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { safeValue, writeJson } from "@unpublished/contracts";
import type { Migration } from "./migration.ts";

/** Without `.json`, as in a history. */
export const unfinishedName = "next";
const pathOf = (folder: string, name: string) => join(folder, "migrations", `${name}.json`);

/** Gives what a reader of the file gets. Throws if the file cannot be written, and then the old one stands as it was. */
export async function writeMigration(folder: string, name: string, migration: Migration): Promise<Migration> {
  refuseWhatJsonCannotHold(migration);
  const { format, after, changes, adopted, packages, model, hidden, hiddenFields, hash } = migration;
  const parts = Object.entries({ format, after, changes, adopted, packages, model, hidden, hiddenFields, hash });
  const text = writeJson(new Map(parts.filter(([, part]) => part !== undefined)));
  await replace(pathOf(folder, name), text);
  return JSON.parse(text);
}

export const removeUnfinished = (folder: string): Promise<void> => rm(pathOf(folder, unfinishedName), { force: true });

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
