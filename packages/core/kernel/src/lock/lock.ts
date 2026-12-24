// The door of this folder: compares an app with its lock file, and writes that file (RFC 15).
import type { LockOutcome } from "@unpublished/contracts";
import { type AppToLock, compareWithLock } from "./app-lock.ts";
import { writeLock } from "./write-lock.ts";

export { lockProblemOf, versionIn } from "./app-lock.ts";

/** Writes `plugins.lock.json` for an app that was checked, and says what changed since the file before. */
export async function updateLock(app: AppToLock): Promise<LockOutcome> {
  const state = await compareWithLock(app);
  if (state.before === "invalid" && state.isNewer) {
    return { ok: false, problems: [state.problem] }; // This framework would throw away what it cannot read.
  }
  const written = await writeLock(app.folder, state.text);
  if (typeof written !== "boolean") {
    return { ok: false, problems: [written] };
  }
  const differences = state.before === "compared" ? state.differences : [];
  return { ok: true, written, before: state.before, differences };
}
