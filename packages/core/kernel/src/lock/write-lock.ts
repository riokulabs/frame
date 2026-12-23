// Puts the text of a lock file on the disk, whole or not at all (RFC 15 rules 16 to 18).
import { randomBytes } from "node:crypto";
import { open, readFile, rename, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { LockProblem } from "@unpublished/contracts";
import { shownPath } from "../shown.ts";

export const fileName = "plugins.lock.json";

/** Nothing if there is no file that can be read. Reading a pipe would never end. */
async function oldText(path: string): Promise<string | undefined> {
  try {
    return (await stat(path)).isFile() ? await readFile(path, "utf8") : undefined;
  } catch {
    return undefined;
  }
}

async function replace(path: string, text: string): Promise<void> {
  const unfinished = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  const file = await open(unfinished, "wx"); // Never a file that is there already.
  try {
    try {
      await file.writeFile(text);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(unfinished, path);
  } catch (error) {
    await rm(unfinished, { force: true }).catch(() => undefined); // The first error is the one to report.
    throw error;
  }
}

/** Such as "EACCES: permission denied", without the paths that follow. */
const reasonOf = (error: unknown): string =>
  String((error as Error).message)
    .split(",", 1)
    .join();

/** Says whether it wrote, or why it could not. */
export async function writeLock(appFolder: string, text: string): Promise<boolean | LockProblem> {
  const path = join(resolve(appFolder), fileName);
  if ((await oldText(path))?.replaceAll("\r\n", "\n") === text) {
    return false;
  }
  try {
    await replace(path, text);
    return true;
  } catch (error) {
    return {
      code: "app.lock_not_written",
      plugins: [],
      differences: [],
      message: `The lock file was not written: ${reasonOf(error)}.`,
      where: [shownPath(path)],
      fix: "make the folder writable, or free some space.",
    };
  }
}
