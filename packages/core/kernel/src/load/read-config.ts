// Reads the configuration of an app without running anything (RFC 9 rules 1 to 18, RFC 13 rule 90, RFC 14 rule 55, RFC 22
// rule 19).
import { isBuiltin } from "node:module";
import { join, resolve } from "node:path";
import {
  type AppConfig,
  closestName,
  type JsonPlace,
  type LoadProblem,
  readJson,
  safeText,
} from "@unpublished/contracts";
import { quoted, shownPath, shownSteps } from "../shown.ts";
import { readOrdinary } from "./read-ordinary.ts";

/** Of `settings`, only that it is an object without repeated names is checked (RFC 10 rule 11). */
export type ConfigRead = { ok: true; config: AppConfig } | { ok: false; problems: LoadProblem[] };

interface Expected {
  what: string;
  fix: string;
  /** Then a text that does not fit is "another text". */
  isText?: true;
  fits(value: unknown): boolean;
}

const fileName = "app.config.json";
const maximumDepth = 20;
const packageName = /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
const forbiddenNames = ["__proto__", "constructor", "prototype"];

/** RFC 9 rule 11. */
export const isPackageName = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 214 && packageName.test(value) && !isBuiltin(value);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const allowing = (what: string, such: string): Expected => ({
  what: `An object with the ${what}`,
  fix: `write an object, such as { "mail-a": ["${such}"] }.`,
  fits: isObject,
});

const outerNames = new Map<string, Expected>([
  [
    "app",
    {
      what: "A text of 1 to 100 characters",
      fix: "write the app's name.",
      isText: true,
      fits: (value) => typeof value === "string" && value.isWellFormed() && value !== "" && [...value].length <= 100,
    },
  ],
  [
    "plugins",
    {
      what: "A list of the names of packages",
      fix: 'write a list, such as ["mail-a"].',
      fits: (value) => Array.isArray(value),
    },
  ],
  [
    "providers",
    {
      what: "An object with the names of packages",
      fix: 'write an object, such as { "comm.notify": "mail-a" }.',
      fits: isObject,
    },
  ],
  [
    "settings",
    {
      what: "An object with the settings of each plugin",
      fix: 'write an object, such as { "mail-a": { "port": 587 } }.',
      fits: isObject,
    },
  ],
  ["mayWrite", allowing("collections that each plugin may write", "ticket")],
  ["mayUse", allowing("rights to what belongs to others that each plugin may use", "ticket.read")],
  ["mayHear", allowing("events of others that each plugin may follow", "ticket.escalated")],
  ["mayHold", allowing("collections whose records each plugin may hold back", "ticket")],
  [
    "mayOpen",
    {
      what: "An object with the routes that each plugin may open",
      fix: 'write an object, such as { "mail-a": { "GET /surveys/:id": { "from": "anyone" } } }.',
      fits: isObject,
    },
  ],
  [
    "$schema",
    {
      what: "A text",
      fix: "write the path of the JSON Schema, or take it out.",
      fits: (value) => typeof value === "string",
    },
  ],
]);

const aPackage: Expected = {
  what: "The name of a package",
  fix: 'write the name under which the package is installed, such as "mail-a". Paths, addresses and modules of Node.js are none.',
  isText: true,
  fits: isPackageName,
};

const listOf = (what: string, which: string, such: string) => ({
  list: { what: `A list of the names of ${what}s`, fix: `write a list, such as ["${such}"].`, fits: Array.isArray },
  entry: {
    what: `The name of a ${what}`,
    fix: `write the name of a ${what} ${which}, such as "${such}".`,
    fits: (value: unknown) => typeof value === "string",
  },
});
/** What the app allows each plugin, by its name in the configuration. */
const allowed: ReadonlyMap<string, { readonly list: Expected; readonly entry: Expected }> = new Map([
  ["mayWrite", listOf("collection", "that this plugin may write", "ticket")],
  ["mayUse", listOf("right", "that this plugin may use", "ticket.read")],
  ["mayHear", listOf("event", "that this plugin may follow", "ticket.escalated")],
  ["mayHold", listOf("collection", "whose records this plugin may hold back", "ticket")],
]);

const required = [
  ["app", "add it: a text of 1 to 100 characters."],
  ["plugins", "add it: a list of the names of packages. It may be empty."],
] as const;

const shownPlace = ([outer, ...inner]: JsonPlace) => safeText(String(outer)) + shownSteps(inner);

const problemAt = (place: JsonPlace, message: string, fix: string): LoadProblem => ({
  code: "app.invalid_config",
  plugins: [],
  message,
  where: [place.length === 0 ? fileName : `${fileName}: ${shownPlace(place)}`],
  fix,
});

function kindOf(value: unknown, isTextExpected = false): string {
  switch (typeof value) {
    case "string":
      return isTextExpected ? "another text" : "a text";
    case "number":
      return "a number";
    case "boolean":
      return "true or false";
    default:
      return value === null ? "null" : Array.isArray(value) ? "a list" : "an object";
  }
}

function checkOuterName(name: string, config: Record<string, unknown>): LoadProblem | undefined {
  const expected = outerNames.get(name);
  if (expected !== undefined) {
    return checkValue([name], config[name], expected);
  }
  const absent = [...outerNames.keys()].filter((known) => !Object.hasOwn(config, known));
  const suggestion = closestName(name, absent);
  const names =
    '"app", "plugins", "providers", "settings", "mayWrite", "mayUse", "mayHear", "mayHold", "mayOpen" and "$schema"';
  return problemAt(
    [name],
    `${quoted(name)} is no name in an app's configuration.`,
    suggestion === undefined ? `take it out. The names are ${names}.` : `write "${suggestion}", or take it out.`,
  );
}

function checkValue(place: JsonPlace, value: unknown, { what, fix, isText, fits }: Expected): LoadProblem | undefined {
  return fits(value) ? undefined : problemAt(place, `${what} belongs here. This is ${kindOf(value, isText)}.`, fix);
}

/** Checks one place, which is not repeated and lies in nothing that is wrong. */
function checkPlace(place: JsonPlace, config: Record<string, unknown>): LoadProblem | undefined {
  const [outer, inner] = place;
  if (place.length === 1) {
    return checkOuterName(String(outer), config);
  }
  const each = allowed.get(String(outer));
  if (each !== undefined) {
    return checkAllowed(place, config[String(outer)] as Record<string, unknown>, each);
  }
  if (outer === "mayOpen") {
    return checkOpened(place, config[outer] as Record<string, unknown>);
  }
  if (inner === undefined || (outer !== "plugins" && outer !== "providers")) {
    return undefined;
  }
  if (outer === "providers" && forbiddenNames.includes(String(inner))) {
    return problemAt(place, `${quoted(String(inner))} cannot be the name of a capability.`, "take it out.");
  }
  return checkValue(place, (config[outer] as Record<string | number, unknown>)[inner], aPackage);
}

/** Of a route that a plugin may open. The start says whether there is such a route. */
const openedParts: ReadonlyMap<string, Expected> = new Map([
  [
    "from",
    {
      what: '"anyone" or "signed"',
      fix: "write one of them as the route has it, or take it out.",
      isText: true,
      fits: (value) => value === "anyone" || value === "signed",
    },
  ],
  ["runsAs", { what: "true", fix: "write true, or take it out.", fits: (value) => value === true }],
]);
const anOpenRoute: Expected = {
  what: "An object that says what is allowed there",
  fix: 'write an object, such as { "from": "anyone" } or { "runsAs": true }.',
  fits: isObject,
};

/** A place inside `mayOpen`: the name of a package, an address, or what is allowed there. */
function checkOpened(place: JsonPlace, byPackage: Record<string, unknown>): LoadProblem | undefined {
  const [, name = "", address, part] = place.map(String);
  if (forbiddenNames.includes(name) || !isPackageName(name)) {
    return problemAt(place, `${quoted(name)} cannot be the name of a package.`, aPackage.fix);
  }
  const routes = byPackage[name];
  if (address === undefined) {
    const fix = 'write an object, such as { "GET /surveys/:id": { "from": "anyone" } }.';
    return checkValue(place, routes, { what: "An object with addresses", fix, fits: isObject });
  }
  const opened = (routes as Record<string, unknown>)[address];
  if (part === undefined) {
    return checkValue(place, opened, anOpenRoute);
  }
  const expected = openedParts.get(part);
  return expected === undefined
    ? problemAt(place, `${quoted(part)} says nothing here.`, 'take it out. The names are "from" and "runsAs".')
    : checkValue(place, (opened as Record<string, unknown>)[part], expected);
}

/** A place inside `mayWrite` and the like: the name of a package, or an entry of its list. */
function checkAllowed(
  place: JsonPlace,
  lists: Record<string, unknown>,
  each: { list: Expected; entry: Expected },
): LoadProblem | undefined {
  const name = String(place[1]);
  const index = place[2];
  if (forbiddenNames.includes(name) || !isPackageName(name)) {
    return problemAt(place, `${quoted(name)} cannot be the name of a package.`, aPackage.fix);
  }
  if (index === undefined) {
    return checkValue(place, lists[name], each.list);
  }
  const names = lists[name] as readonly unknown[];
  const value = names[Number(index)];
  return names.indexOf(value) < Number(index)
    ? problemAt(place, "The same name stands in this list already.", "take it out.")
    : checkValue(place, value, each.entry);
}

function checkPlaces(
  config: Record<string, unknown>,
  places: readonly JsonPlace[],
  repeated: readonly JsonPlace[],
): LoadProblem[] {
  const keyOf = (place: JsonPlace) => JSON.stringify(place);
  const repeatedKeys = new Set(repeated.map(keyOf));
  const wrong = new Set<string>();
  return places.flatMap((place) => {
    // Nothing is checked inside what is wrong, and a repeated name is reported where it stands first.
    if (place.some((_, index) => wrong.has(keyOf(place.slice(0, index + 1))))) {
      return [];
    }
    const problem = repeatedKeys.has(keyOf(place))
      ? problemAt(
          place,
          `${quoted(String(place.at(-1)))} stands more than once in the same object.`,
          "keep one of them.",
        )
      : checkPlace(place, config);
    if (problem === undefined) {
      return [];
    }
    wrong.add(keyOf(place));
    return [problem];
  });
}

function notLoaded(path: string, message: string, fix: string, after = ""): ConfigRead {
  return {
    ok: false,
    problems: [{ code: "app.config_not_loaded", plugins: [], message, where: [shownPath(path) + after], fix }],
  };
}

/** Checks the content of the file at `path`, which is only named in problems. */
export function checkConfig(bytes: Uint8Array, path: string): ConfigRead {
  const json = readJson(bytes, maximumDepth);
  if (!json.ok) {
    if (json.mistake !== undefined) {
      const { what, line, column } = json.mistake;
      const message = what === "comment" ? "Here is a comment. JSON has none." : "Here is a comma too many.";
      return notLoaded(path, message, "take it out.", `:${line}:${column}`);
    }
    switch (json.reason) {
      case "encoding":
        return notLoaded(path, "The file is not UTF-8.", "save it as UTF-8.");
      case "syntax":
        return notLoaded(
          path,
          "The file is not JSON.",
          "repair it at this line and column.",
          `:${json.line}:${json.column}`,
        );
      case "depth": {
        const start = `from line ${json.line}, column ${json.column}`;
        const message = `Lists and objects lie more than ${maximumDepth} levels inside each other, ${start}.`;
        return { ok: false, problems: [problemAt([], message, "take levels out.")] };
      }
    }
  }
  const { value, places, repeated } = json;
  if (!isObject(value)) {
    const message = `The file has to hold an object. This is ${kindOf(value)}.`;
    return { ok: false, problems: [problemAt([], message, 'write { "app": "my-app", "plugins": [] }.')] };
  }
  const problems = [
    ...required
      .filter(([name]) => !Object.hasOwn(value, name))
      .map(([name, fix]) => problemAt([name], `The configuration has no "${name}".`, fix)),
    ...checkPlaces(value, places, repeated),
  ];
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const { $schema: _, ...config } = value;
  return { ok: true, config: config as unknown as AppConfig };
}

export async function readConfig(appFolder: string): Promise<ConfigRead> {
  const path = join(resolve(appFolder), fileName);
  const read = await readOrdinary(path, { mayBeLink: true });
  if (read.ok) {
    return checkConfig(read.bytes, path);
  }
  switch (read.reason) {
    case "absent":
      return notLoaded(path, "There is no such file.", "create it, or start in the app's folder.");
    case "folder":
      return notLoaded(path, "This is a folder.", "put the file in its place.");
    case "not ordinary":
      return notLoaded(path, "This is no ordinary file.", "put an ordinary file in its place.");
    case "too large":
      return notLoaded(path, "The file has more than 1 MiB.", "make it smaller.");
    case "unreadable": {
      const message = `The file cannot be opened (${read.code}).`;
      return notLoaded(path, message, "see to it that whoever starts the app may read it.");
    }
  }
}
