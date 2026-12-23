// Locks an app whose schema files are right (RFC 26 rule 1, RFC 15 rule 13).
import { resolve } from "node:path";
import type { LockOutcome } from "@unpublished/contracts";
import { readUnlocked, updateLock } from "@unpublished/kernel";
import type { Prepared } from "./prepared.ts";
import { modelOf, similarOf, withFolders } from "./read-model.ts";

export type Locked = Omit<Extract<LockOutcome, { ok: true }>, "ok">;

/**
 * Writes the lock file of an app, or gives what is wrong with the app or its schema files and leaves the file as it is.
 * `readModel` cannot be asked first: it needs the file that is written here. No code of the app or a plugin runs.
 */
export async function lockChecked(appFolder: string): Promise<Prepared<Locked>> {
  const folder = resolve(appFolder); // Once: the current folder may change between the steps.
  const unlocked = await readUnlocked(folder);
  const read = await withFolders(folder, unlocked.ok ? { ok: true, app: unlocked } : unlocked);
  if (!read.ok) {
    return { ok: false, problems: read.problems, notRun: ["schema"] };
  }
  const model = await modelOf(folder, read.app, read.warnings);
  if (!model.ok) {
    return { ok: false, problems: model.problems, notRun: [], ...similarOf(read) };
  }
  const outcome = await updateLock(read.app);
  if (!outcome.ok) {
    return { ok: false, problems: outcome.problems, notRun: [], ...similarOf(read) };
  }
  const { ok: _, ...locked } = outcome;
  return { ok: true, value: locked };
}
