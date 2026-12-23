// The file with settings on this computer (RFC 10 rules 12 and 13).
import { isAbsolute } from "node:path";
import { type LoadProblem, readJson } from "@unpublished/contracts";
import { quoted, shownPath } from "../shown.ts";
import type { SettingsProblem } from "./problem.ts";
import { type LimitedRead, readLimited } from "./read-limited.ts";

export type SettingsFile =
  { ok: true; content: Readonly<Record<string, unknown>> } | { ok: false; problem: SettingsProblem };

const variable = "APP_SETTINGS_FILE";
const mostBytes = 1024 * 1024;
const maximumDepth = 20;

const refused = (where: LoadProblem["where"][number], message: string, fix: string): SettingsFile => ({
  ok: false,
  problem: {
    code: "settings.file_not_loaded",
    plugins: [],
    message,
    where: [where],
    fix: `${fix}, or take the variable ${variable} away.`,
  },
});

function notRead(path: string, read: Exclude<LimitedRead, { ok: true }>, milliseconds: number): SettingsFile {
  const where = shownPath(path);
  switch (read.reason) {
    case "absent":
      return refused(where, "There is no such file.", "create it");
    case "folder":
      return refused(where, "This is a folder.", "name a file");
    case "too large":
      return refused(where, "The file has more than 1 MiB.", "make it smaller");
    case "too late":
      return refused(where, `The file was not read within ${milliseconds / 1000} seconds.`, "name another file");
    case "unreadable": {
      const fix = "see to it that whoever starts the app may read it";
      return refused(where, `The file cannot be read (${read.code}).`, fix);
    }
  }
}

function checkContent(bytes: Uint8Array, path: string): SettingsFile {
  const where = shownPath(path);
  const json = readJson(bytes, maximumDepth);
  if (!json.ok) {
    switch (json.reason) {
      case "encoding":
        return refused(where, "The file is not UTF-8.", "save it as UTF-8");
      case "syntax":
        return refused(
          `${where}:${json.line}:${json.column}`,
          "The file is not JSON.",
          "repair it at this line and column",
        );
      case "depth": {
        const message = `Lists and objects lie more than ${maximumDepth} levels inside each other.`;
        return refused(where, message, "take levels out");
      }
    }
  }
  const [repeated] = json.repeated;
  if (repeated !== undefined) {
    const message = `The name ${quoted(String(repeated.at(-1)))} stands more than once in the same object.`;
    return refused(where, message, "keep one of them");
  }
  const { value } = json;
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? { ok: true, content: value as Record<string, unknown> }
    : refused(where, "The file does not hold an object.", 'write an object, such as { "mail-a": { "port": 587 } }');
}

/** `path` is what the variable holds. */
export async function readSettingsFile(path: string, milliseconds: number): Promise<SettingsFile> {
  if (!isAbsolute(path)) {
    const where = path === "" ? `environment: ${variable}` : shownPath(path);
    return refused(where, "This is not a full path.", "write the path from the root of the computer");
  }
  const read = await readLimited(path, mostBytes, milliseconds);
  return read.ok ? checkContent(read.bytes, path) : notRead(path, read, milliseconds);
}
