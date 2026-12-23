// Locks an app: what it resolves to goes into a file that is committed (RFC 15).
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type LockOutcome, readJson } from "@unpublished/contracts";
import { checkApp } from "../load/load.ts";
import { lockText } from "./lock-text.ts";
import { readLock } from "./read-lock.ts";
import { fileName, writeLock } from "./write-lock.ts";

/** The version in the `package.json` of a plugin, if it has one that can be read (rule 5). */
async function versionIn(folder: string): Promise<string | null> {
  const bytes = await readFile(join(folder, "package.json")).catch(() => undefined);
  const json = bytes === undefined ? undefined : readJson(bytes, Number.POSITIVE_INFINITY);
  const content = json?.ok ? json.value : undefined;
  if (typeof content !== "object" || content === null) {
    return null;
  }
  const { version } = content as { version?: unknown };
  return typeof version === "string" ? version : null;
}

/** Writes `plugins.lock.json`, or gives every problem of the first step that has one. It runs no code of a plugin. */
export async function lockApp(
  appFolder: string,
): Promise<{ ok: true; written: boolean } | Extract<LockOutcome, { ok: false }>> {
  const checked = await checkApp(appFolder);
  if (!checked.ok) {
    return checked;
  }
  const before = await readLock(join(resolve(appFolder), fileName));
  if (before.found === "invalid" && before.isNewer) {
    return { ok: false, problems: [before.problem] };
  }
  const plugins = await Promise.all(
    checked.plugins.map(async ({ name, folder, manifest }) => ({ name, manifest, version: await versionIn(folder) })),
  );
  const written = await writeLock(appFolder, lockText(checked.config, checked.resolution, plugins));
  return typeof written === "boolean" ? { ok: true, written } : { ok: false, problems: [written] };
}
