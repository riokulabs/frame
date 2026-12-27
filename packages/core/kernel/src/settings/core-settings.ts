// The settings of the framework itself, which stand under the key `core` beside those of the plugins (RFC 20 rules 27 to 33).
// Those for requests: RFC 36 rules 10 and 14. `signUp`: RFC 45 rule 4.
// `failuresPerNetwork` and `signUpsPerNetwork`: RFC 52 rule 2.
// `host` and `port`: RFC 31 rule 11 and RFC 47 rule 3. `proxies`: RFC 47 rule 5. `publicUrl`: RFC 31 rule 7.
import { isIP } from "node:net";
import { type CoreValues, isSafe, type Mode, modeOf, type Origins, type Place } from "../safety/safety.ts";
import { shownSteps } from "../shown.ts";
import type { Chosen, KnownPlugin } from "./check-given.ts";
import type { Given } from "./check-places.ts";
import type { Statement } from "./check-statement.ts";
import { variableOf } from "./environment.ts";
import { readNetwork } from "./network.ts";
import type { SettingsProblem } from "./problem.ts";
import { isSecret } from "./secret.ts";

export interface CoreRequest {
  /** The names of those that this app cannot do without. */
  required?: readonly string[];
  /** Follows no reference, because a check of a plugin needs no secret of the framework (rule 33). */
  isForCheck: boolean;
  /** Follows the password of the account for migrations, and not that of the app (RFC 26 rule 48). */
  forMigrations?: boolean;
}

// The drivers take an empty text for none, and then use a value from the environment, such as PGDATABASE.
const text = { type: "string", minLength: 1 } as const;
const secret = { type: "string", secret: true } as const;

const megabyte = 1_048_576;

/** A part of the name of a host. */
const label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";

const workspaceHost = {
  pattern: new RegExp(`^\\*(?:\\.${label})+$`),
  described: '"*." and the name of a host, such as "*.example.com": small letters, digits and hyphens, and no port',
};

// A last part of digits alone would be a wrong address of IPv4, such as 127.0.0.256, and some programs read 127.1 as one.
const hostName = new RegExp(`^(?!(?:.*\\.)?[0-9]+$)${label}(?:\\.${label})*$`);
const host = {
  pattern: { test: (given: string) => isIP(given) !== 0 || hostName.test(given) },
  described: 'an IP address or the name of a host, such as "127.0.0.1": small letters, digits and hyphens, and no port',
};

const port = "(?::(?:[1-9]\\d{0,3}|[1-5]\\d{4}|6[0-4]\\d{3}|65[0-4]\\d{2}|655[0-2]\\d|6553[0-5]))?";
/** Also one with `http`: whether that is safe, another rule says, and only in production. */
const address = new RegExp(`^https?://(\\[[0-9a-f:.]+\\]|[^\\[\\]:/]+)${port}$`);
const publicUrl = {
  pattern: {
    test(given: string) {
      const [, name] = address.exec(given) ?? [];
      return name !== undefined && host.pattern.test(name.replace(/^\[|\]$/g, ""));
    },
  },
  described:
    'an address such as "https://desk.example.com", perhaps with a port, in small letters, and nothing behind it, also no "/"',
};

/** A page on this computer. Only an app in development takes one, as `onlyInDevelopment` says. */
const pageHere = new RegExp(`^http://(?:localhost|127\\.0\\.0\\.1|\\[::1\\])${port}$`);
const pageAddress = {
  pattern: {
    test: (given: string) => pageHere.test(given) || (given.startsWith("https://") && publicUrl.pattern.test(given)),
  },
  described:
    'the whole address of one website, such as "https://shop.example.com", perhaps with a port, in small letters, without "*" and with nothing behind it, also no "/". In development, "http://localhost:5173" is one too',
};

const [fewestDays, mostDays] = [30, 3650];
const daysIn = (given: unknown): number =>
  Number(typeof given === "string" ? /^([1-9]\d{1,3}) days$/.exec(given)?.[1] : undefined);
const days = {
  pattern: { test: (given: string) => daysIn(given) >= fewestDays && daysIn(given) <= mostDays },
  described: `a number of days from "${fewestDays} days" to "${mostDays} days"`,
};
const usuallyKept = { keepHistory: "400 days", keepValues: "90 days" } as const;

const network = {
  pattern: { test: (given: string) => readNetwork(given) !== undefined },
  described:
    'an address such as "10.0.0.5", or a network such as "10.0.0.0/8" or "fd00::/8": at most /8 for IPv4 and /7 for IPv6, and never one that holds all of IPv4',
};

const properties: Statement["properties"] = {
  // No default: whoever reads it takes an absent one for `production` (RFC 26 rule 27).
  environment: { ...text, enum: ["development", "test", "production"] },
  databaseEngine: { ...text, enum: ["postgres", "mariadb"] },
  databaseHost: text,
  databasePort: { type: "integer", minimum: 1, maximum: 65_535 },
  databaseName: text,
  /** Whether the app serves one company or many. With many, the list of them stands in a database of its own. */
  workspaces: { ...text, enum: ["one", "many"], default: "one" },
  controlDatabaseName: text,
  databaseUser: text,
  databasePassword: secret,
  // For migrations under another account (RFC 26 rule 48).
  databaseMigrationUser: text,
  databaseMigrationPassword: secret,
  databaseTls: { type: "boolean", default: true },
  databaseCa: secret,
  databaseConnections: { type: "integer", minimum: 1, maximum: 1000, default: 10 },
  // To switch the keeping of statements off, until the first release. No default: it depends on the mode.
  databaseStatements: { ...text, enum: ["kept", "compared", "anew"] },
  databaseAppHost: text,
  appKey: secret,
  // Its default is in `withHost`, because it holds in development alone.
  host: { type: "string", maxLength: 253, form: host },
  port: { type: "integer", minimum: 1, maximum: 65_535, default: 3000 },
  proxies: {
    ...{ type: "array", items: { type: "string", form: network }, maxItems: 50, default: [] },
    description:
      "The programs in front of the app. What they say of the sender of a request counts, so name only them, and never a network with people in it: each of them could choose the address that counts as theirs.",
  },
  publicUrl: { type: "string", maxLength: 300, form: publicUrl },
  allowOrigins: {
    ...{ type: "array", items: { type: "string", form: pageAddress }, maxItems: 50, default: [] },
    description:
      "The addresses of other websites whose pages may use the app. Such a page can do in the browser of a member all that the member can, so name only your own.",
  },
  bodyLimit: { type: "integer", minimum: 1, maximum: 16 * megabyte, default: megabyte },
  workspaceHost: { type: "string", maxLength: 253, form: workspaceHost },
  workspaceHeader: { type: "boolean", default: false },
  jobPlaces: { type: "integer", minimum: 0, maximum: 100, default: 5 },
  /** How many processes `start` runs in production, behind one port. */
  processes: { type: "integer", minimum: 1, maximum: 64, default: 1 },
  requestsAtOnce: { type: "integer", minimum: 10, maximum: 100_000, default: 1000 },
  /** In milliseconds. A request that takes as long has a line in the log. */
  slowMs: { type: "integer", minimum: 1, maximum: 60_000, default: 1000 },
  /** `false`: nothing of what the app measures leaves the computer, whatever address a platform has set. */
  telemetry: { type: "boolean", default: true },
  /** How long the history of a record says who changed what, and how long it has the old and new values. */
  keepHistory: { type: "string", form: days, default: usuallyKept.keepHistory },
  keepValues: { type: "string", form: days, default: usuallyKept.keepValues },
  signUp: { type: "boolean", default: false },
  /** The role of whoever signs in and was never a member (RFC 45 rules 42 and 43). Absent: signing in makes no member. */
  signUpRole: text,
  failuresPerNetwork: { type: "integer", minimum: 1, maximum: 100_000, default: 100 },
  signUpsPerNetwork: { type: "integer", minimum: 1, maximum: 100_000, default: 5 },
};

/** No package has this name, so nothing takes the framework for a plugin. */
const noPackage = "";

/** The framework as something that takes settings. */
export const coreWith = (required: readonly string[] = []): KnownPlugin => ({
  ...{ name: noPackage, key: "core", properties, required },
});

/** The settings that only the place where the app runs can know, and what to write there. */
const fromOutside: Readonly<Record<string, string>> = {
  environment: '"development", "test" or "production"',
  proxies: 'the list, such as ["127.0.0.1"],',
  allowOrigins: 'the list, such as ["https://shop.example.com"],',
};

/**
 * What the configuration gives, where each of these is refused whatever stands there: the same files run everywhere, so
 * they cannot know it (RFC 26 rule 27, RFC 47 rule 5).
 */
export const withoutOutside = (fromConfig: readonly Given[], where: string): Given[] =>
  fromConfig.map((given) => {
    const { plugin, setting } = given.target ?? {};
    const value = setting === undefined || !Object.hasOwn(fromOutside, setting) ? undefined : fromOutside[setting];
    if (plugin?.name !== noPackage || setting === undefined || value === undefined) {
      return given;
    }
    const problem: SettingsProblem = {
      code: "settings.invalid_value",
      plugins: [],
      message: `"${setting}" of core comes only from outside the app, and never from app.config.json.`,
      where: [where + shownSteps([plugin.key, setting])],
      fix: `take it out, and write ${value} in the variable ${variableOf(plugin.key, setting)}.`,
    };
    return { target: given.target, checked: { ok: false, problems: [problem] } };
  });

/** Those of a setting that has a value. A secret is not among them. */
const valuesIn = (chosen: ReadonlyMap<string, Chosen>): CoreValues =>
  Object.fromEntries([...chosen].flatMap(([setting, given]) => ("value" in given ? [[setting, given.value]] : [])));

/**
 * The mode, and in development the host that holds when none is set. In production an absent one is missing: nobody may
 * listen at an address that the operator did not choose.
 */
export function withHost(
  chosen: ReadonlyMap<string, Chosen>,
  from: ReadonlyMap<string, Place>,
): { chosen: ReadonlyMap<string, Chosen>; mode: Mode; missing: readonly string[] } {
  const origins: Origins = Object.fromEntries(from);
  const mode = modeOf(valuesIn(chosen), origins);
  if (from.has("host")) {
    return { chosen, mode, missing: [] };
  }
  return mode.mode === "development"
    ? { chosen: new Map([...chosen, ["host", { value: "127.0.0.1" }]]), mode, missing: [] }
    : { chosen, mode, missing: ["host"] };
}

/**
 * The password that nobody needs, so its reference is not followed: a running app never learns that of the account for
 * migrations, and a migration that has an account of its own never learns that of the app (RFC 26 rule 48).
 */
export function unusedPassword(chosen: ReadonlyMap<string, Chosen>, forMigrations: boolean): string | undefined {
  if (!forMigrations) {
    return "databaseMigrationPassword";
  }
  return chosen.has("databaseMigrationUser") || chosen.has("databaseMigrationPassword")
    ? "databasePassword"
    : undefined;
}

/** What makes a start unsafe, once every secret was looked for. A setting with another problem already gets no second one. */
export function risksOf(
  { chosen, from, mode }: { chosen: ReadonlyMap<string, Chosen>; from: ReadonlyMap<string, Place>; mode: Mode },
  values: ReadonlyMap<string, { value: unknown }>,
  filesOfDeveloper: ReadonlySet<Place>,
): SettingsProblem[] {
  const key = values.get("appKey")?.value;
  const judged = { ...valuesIn(chosen), ...(isSecret(key) ? { appKey: key.reveal() } : {}) };
  const unknown = new Set([...from.keys()].filter((setting) => !values.has(setting)));
  const ofDeveloper = new Map([...from].filter(([, place]) => filesOfDeveloper.has(place)));
  return isSafe(judged, mode, unknown, ofDeveloper).map((problem) => ({
    ...problem,
    plugins: [],
    where: [...problem.where],
  }));
}

/** The first one wins (RFC 26 rule 28). */
const inOrder: readonly Place[] = ["variables", ".env", "settings file", "app.config.json"];

/**
 * `databaseTls: false` was meant for the host that its place knows. If another place that wins names the host, the
 * connection is encrypted, or the password of that database would go out for everybody on the way to read.
 */
export function withTls(
  chosen: ReadonlyMap<string, Chosen>,
  from: ReadonlyMap<string, Place>,
): ReadonlyMap<string, Chosen> {
  const [host, tls] = [from.get("databaseHost"), from.get("databaseTls")];
  const isForOther = host !== undefined && tls !== undefined && inOrder.indexOf(host) < inOrder.indexOf(tls);
  return isForOther ? new Map([...chosen, ["databaseTls", { value: true }]]) : chosen;
}

const says = (word: string, all: readonly Given[]): boolean =>
  all.some(
    ({ target, checked }) =>
      target?.plugin.name === noPackage &&
      target.setting === "environment" &&
      checked.ok &&
      "value" in checked.chosen &&
      checked.chosen.value === word,
  );
/** Whether one of these places says that the app runs in production. */
export const saysProduction = (all: readonly Given[]): boolean => says("production", all);

/** The files that say "development" themselves, also if a variable has overridden the word. */
export const filesOfDeveloper = (places: readonly (readonly [Place, readonly Given[]])[]): ReadonlySet<Place> =>
  new Set(places.flatMap(([place, all]) => (place !== "variables" && says("development", all) ? [place] : [])));

/** Without encryption, whoever sits between a member and the page could put code of their own into it. */
export function onlyInDevelopment(
  chosen: ReadonlyMap<string, Chosen>,
  { mode }: Mode,
): ReadonlyMap<string, SettingsProblem> {
  const given = chosen.get("allowOrigins");
  const pages = given !== undefined && "value" in given && Array.isArray(given.value) ? given.value : [];
  const isWrong = mode !== "development" && pages.some((page) => String(page).startsWith("http:"));
  return new Map(isWrong ? [["allowOrigins", notEncrypted]] : []);
}

const notEncrypted: SettingsProblem = {
  code: "settings.invalid_value",
  plugins: [noPackage],
  message: '"allowOrigins" of core has an address that begins with "http:", and only an app in development takes one.',
  where: ['settings["core"]["allowOrigins"]'],
  fix: 'write the address of the page with "https://", or take it out.',
};

/** Values without their entry could be shown by nobody. */
export function keptTooLong(chosen: ReadonlyMap<string, Chosen>): ReadonlyMap<string, SettingsProblem> {
  const [entries, values] = (["keepHistory", "keepValues"] as const).map((name) => {
    const given = chosen.get(name);
    return daysIn(given !== undefined && "value" in given ? given.value : usuallyKept[name]);
  });
  const isWrong = entries !== undefined && values !== undefined && values > entries;
  return new Map(isWrong ? [["keepValues", keptLonger(entries, values)]] : []);
}

const keptLonger = (entries: number, values: number): SettingsProblem => ({
  code: "settings.invalid_value",
  plugins: [noPackage],
  message: `"keepValues" of core is ${values} days, and "keepHistory" only ${entries}. No value is kept longer than its entry.`,
  where: ['settings["core"]["keepValues"]'],
  fix: `write "${entries} days" or less for "keepValues", or more for "keepHistory".`,
});

/** What an app with many companies needs besides, by the names of the settings. */
export function neededForMany(chosen: ReadonlyMap<string, Chosen>): {
  readonly missing: readonly string[];
  readonly wrong: ReadonlyMap<string, SettingsProblem>;
} {
  const {
    workspaces,
    controlDatabaseName: control,
    databaseName,
  } = Object.fromEntries([...chosen].flatMap(([setting, given]) => ("value" in given ? [[setting, given.value]] : [])));
  if (workspaces !== "many") {
    return { missing: [], wrong: new Map() };
  }
  if (control === undefined) {
    return { missing: ["controlDatabaseName"], wrong: new Map() };
  }
  const isSame = control === databaseName;
  return { missing: [], wrong: new Map(isSame ? [["controlDatabaseName", sameName]] : []) };
}

const sameName: SettingsProblem = {
  code: "settings.invalid_value",
  plugins: [noPackage],
  message: '"controlDatabaseName" of core names the same database as "databaseName".',
  where: ['settings["core"]["controlDatabaseName"]'],
  fix: "make another database on the same server, empty, and write its name there. The list of companies stands in it.",
};

/** The problem without the framework among the plugins that it is about. */
export const withoutCore = (problem: SettingsProblem): SettingsProblem => ({
  ...problem,
  plugins: problem.plugins.filter((name) => name !== noPackage),
});
