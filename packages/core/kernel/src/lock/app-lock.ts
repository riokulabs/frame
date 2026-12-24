// Compares an app with its lock file (RFC 15 rules 21 to 24).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type AppConfig,
  type LockDifference,
  type LockFile,
  type LockProblem,
  type PluginManifest,
  type Resolution,
  readJson,
} from "@unpublished/contracts";
import { shownPath } from "../shown.ts";
import { compareLocks } from "./compare-lock.ts";
import { lockText } from "./lock-text.ts";
import { readLock } from "./read-lock.ts";
import { fileName } from "./write-lock.ts";

export interface AppToLock {
  /** The full path. */
  folder: string;
  config: AppConfig;
  resolution: Resolution;
  plugins: readonly { name: string; folder: string; manifest: PluginManifest & Record<string, unknown> }[];
}

export type LockState = {
  /** What the lock file of the app would be now. */
  text: string;
} & (
  | { before: "compared"; differences: LockDifference[] }
  | { before: "missing" }
  | { before: "invalid"; problem: LockProblem; isNewer: boolean }
);

/** The version in the `package.json` of a plugin or an app, if it has one that can be read (rule 5). */
export async function versionIn(folder: string): Promise<string | null> {
  const bytes = await readFile(join(folder, "package.json")).catch(() => undefined);
  const json = bytes === undefined ? undefined : readJson(bytes, Number.POSITIVE_INFINITY);
  const content = json?.ok ? json.value : undefined;
  if (typeof content !== "object" || content === null) {
    return null;
  }
  const { version } = content as { version?: unknown };
  return typeof version === "string" ? version : null;
}

/** Reads the lock file of an app, and names each difference to what the app is now. */
export async function compareWithLock({ folder, config, resolution, plugins }: AppToLock): Promise<LockState> {
  const toLock = await Promise.all(
    plugins.map(async (plugin) => ({ ...plugin, version: await versionIn(plugin.folder) })),
  );
  const text = lockText(config, resolution, toLock);
  const read = await readLock(join(folder, fileName));
  if (read.found !== "read") {
    return read.found === "missing"
      ? { text, before: "missing" }
      : { text, before: "invalid", problem: read.problem, isNewer: read.isNewer };
  }
  // Written and read again, so that both sides went the same way (rule 22).
  return { text, before: "compared", differences: compareLocks(read.lock, JSON.parse(text) as LockFile) };
}

/** Why the app may not be loaded, if there is a reason. */
export async function lockProblemOf(app: AppToLock): Promise<LockProblem | undefined> {
  const state = await compareWithLock(app);
  if (state.before === "invalid") {
    return state.problem;
  }
  if (state.before === "missing") {
    return {
      code: "app.lock_missing",
      plugins: [],
      differences: [],
      message: "The app has no lock file.",
      where: [shownPath(join(app.folder, fileName))],
      fix: "lock the app, and commit the file.",
    };
  }
  const { differences } = state;
  if (differences.length === 0) {
    return undefined;
  }
  return {
    code: "app.lock_mismatch",
    plugins: [...new Set(differences.flatMap(({ plugin }) => (plugin === undefined ? [] : [plugin])))],
    differences,
    message: ["The app is not what its lock file records.", ...differences.map(({ text }) => text)].join("\n"),
    where: [fileName],
    fix: "if you want this, lock the app and commit the file. Otherwise install what it records.",
  };
}
