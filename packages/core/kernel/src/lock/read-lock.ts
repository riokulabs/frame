// Reads a lock file, or says why it cannot be used (RFC 15 rules 27 to 31). No problem shows a value from it.
import { lstat, readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import {
  type JsonPlace,
  type JsonRead,
  type LockFile,
  type LockProblem,
  readJson,
  safeText,
} from "@unpublished/contracts";
import { quoted, shownPath, shownSteps } from "../shown.ts";

export type LockRead =
  | { found: "read"; lock: LockFile }
  /** Nothing stands at the path. */
  | { found: "missing" }
  /** `isNewer`: the framework is too old for the file, so nobody may write over it (rule 15). */
  | { found: "invalid"; problem: LockProblem; isNewer: boolean };

/** The 20 levels of a manifest and the three around it (rule 29). */
const maximumDepth = 23;

/** What stands at one place of the file. Without `names` and `each`, anything may stand inside of it. */
interface Form {
  what: string;
  fits(value: unknown): boolean;
  /** All of them are there, and no others. */
  names?: Readonly<Record<string, Form>>;
  /** What each name holds, whatever it is called. */
  each?: Form;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const anObject = { what: "An object", fits: isObject };
const aText: Form = { what: "A text", fits: (value) => typeof value === "string" };
const aTextOrNull: Form = { what: "A text or null", fits: (value) => value === null || aText.fits(value) };
const trueOrFalse: Form = { what: "true or false", fits: (value) => typeof value === "boolean" };

/** Rules 2 to 6. */
const wholeFile: Form = {
  ...anObject,
  names: {
    format: { what: "The number 1", fits: (value) => value === 1 },
    capabilities: {
      ...anObject,
      each: { ...anObject, names: { provider: aText, version: aText, chosen: trueOrFalse } },
    },
    plugins: { ...anObject, each: { ...anObject, names: { version: aTextOrNull, manifest: anObject } } },
  },
};

function invalid(where: string[], message: string, isNewer = false): LockRead {
  const fix = isNewer ? "use a newer framework." : "lock the app again.";
  const problem: LockProblem = { code: "app.lock_invalid", plugins: [], differences: [], message, where, fix };
  return { found: "invalid", problem, isNewer };
}

const shownPlace = ([outer, ...inner]: JsonPlace) => safeText(String(outer)) + shownSteps(inner);

/** What is wrong with the value at `place`, when everything around it is right, and where that is. */
function mistakeAt(place: JsonPlace, content: unknown): [JsonPlace, string] | undefined {
  let form: Form = wholeFile;
  let value = content;
  for (const step of place) {
    if (form.names === undefined && form.each === undefined) {
      return undefined;
    }
    const next = form.each ?? Object.entries(form.names ?? {}).find(([name]) => name === step)?.[1];
    if (next === undefined) {
      return [place, `${quoted(String(step))} is no name that belongs here.`];
    }
    form = next;
    value = (value as Record<string | number, unknown>)[step];
  }
  if (!form.fits(value)) {
    return [place, `${form.what} belongs here.`];
  }
  const absent = Object.keys(form.names ?? {}).find((name) => !Object.hasOwn(value as object, name));
  return absent === undefined ? undefined : [[...place, absent], `"${absent}" is missing.`];
}

/** Checks a file that is JSON. Of rule 27, the first line that applies counts. */
function checkContent({ value, places, repeated }: Extract<JsonRead, { ok: true }>, path: string): LockRead {
  if (!isObject(value)) {
    return invalid([shownPath(path)], "The file has to hold an object.");
  }
  const at = (place: JsonPlace) => `${safeText(basename(path))}: ${shownPlace(place)}`;
  const isFormatTwice = repeated.some((place) => place.length === 1 && place[0] === "format");
  if (!isFormatTwice && Number.isInteger(value.format) && Number(value.format) > 1) {
    return invalid([at(["format"])], "This version of the framework is too old for the lock file.", true);
  }
  if (repeated.length > 0) {
    return invalid(repeated.map(at), "A name stands more than once in the same object.");
  }
  // In the order of the text, which the object does not keep for a name such as 10.
  for (const place of places) {
    const mistake = mistakeAt(place, value);
    if (mistake !== undefined) {
      const [wrong, message] = mistake;
      return invalid([at(wrong)], message);
    }
  }
  return { found: "read", lock: value as unknown as LockFile };
}

const notJson = {
  encoding: "The file is not UTF-8.",
  syntax: "The file is not JSON.",
  depth: `Lists and objects lie more than ${maximumDepth} levels inside each other.`,
};

/** Also true for a link that leads to nothing. */
const isThere = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );

/** `path` is the full one of the file. */
export async function readLock(path: string): Promise<LockRead> {
  let bytes: Uint8Array;
  try {
    if (!(await stat(path)).isFile()) {
      return invalid([shownPath(path)], "This is no ordinary file."); // To open a pipe would never end.
    }
    bytes = await readFile(path);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" && !(await isThere(path))) {
      return { found: "missing" };
    }
    return invalid([shownPath(path)], `The file cannot be opened (${code}).`);
  }
  const json = readJson(bytes, maximumDepth);
  if (!json.ok) {
    const after = json.reason === "encoding" ? "" : `:${json.line}:${json.column}`;
    return invalid([shownPath(path) + after], notJson[json.reason]);
  }
  return checkContent(json, path);
}
