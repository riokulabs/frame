// The settings of the framework itself, which stand under the key `core` beside those of the plugins (RFC 20 rules 27 to 33).
// Those for requests: RFC 36 rules 10 and 14. `signUp`: RFC 45 rule 4.
// `host` and `port`: RFC 31 rule 11.
import { isIP } from "node:net";
import { type CoreValues, isSafe, modeOf, type Origins, type Place } from "../safety/safety.ts";
import { shownSteps } from "../shown.ts";
import type { Chosen, KnownPlugin } from "./check-given.ts";
import type { Given } from "./check-places.ts";
import type { Statement } from "./check-statement.ts";
import { variableOf } from "./environment.ts";
import type { SettingsProblem } from "./problem.ts";

export interface CoreRequest {
  /** The names of those that this app cannot do without. */
  required?: readonly string[];
  /** Follows no reference, because a check of a plugin needs no secret of the framework (rule 33). */
  isForCheck: boolean;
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

const properties: Statement["properties"] = {
  // No default: whoever reads it takes an absent one for `production` (RFC 26 rule 27).
  environment: { ...text, enum: ["development", "test", "production"] },
  databaseEngine: { ...text, enum: ["postgres", "mariadb"] },
  databaseHost: text,
  databasePort: { type: "integer", minimum: 1, maximum: 65_535 },
  databaseName: text,
  databaseUser: text,
  databasePassword: secret,
  databaseTls: { type: "boolean", default: true },
  databaseCa: secret,
  databaseConnections: { type: "integer", minimum: 1, maximum: 1000, default: 10 },
  databaseAppUser: text,
  databaseAppHost: text,
  appKey: secret,
  // Its default is in `withHost`, because it holds in development alone.
  host: { type: "string", maxLength: 253, form: host },
  port: { type: "integer", minimum: 1, maximum: 65_535, default: 3000 },
  bodyLimit: { type: "integer", minimum: 1, maximum: 16 * megabyte, default: megabyte },
  workspaceHost: { type: "string", maxLength: 253, form: workspaceHost },
  workspaceHeader: { type: "boolean", default: false },
  signUp: { type: "boolean", default: false },
};

/** No package has this name, so nothing takes the framework for a plugin. */
const noPackage = "";

/** The framework as something that takes settings. */
export const coreWith = (required: readonly string[] = []): KnownPlugin => ({
  ...{ name: noPackage, key: "core", properties, required },
});

/**
 * What the configuration gives, where `environment` is refused whatever stands there: the same files run everywhere, so
 * they cannot know it (RFC 26 rule 27).
 */
export const withoutEnvironment = (fromConfig: readonly Given[], where: string): Given[] =>
  fromConfig.map((given) => {
    const { plugin, setting } = given.target ?? {};
    if (plugin?.name !== noPackage || setting !== "environment") {
      return given;
    }
    const problem: SettingsProblem = {
      code: "settings.invalid_value",
      plugins: [],
      message: '"environment" of core comes only from outside the app, and never from app.config.json.',
      where: [where + shownSteps([plugin.key, setting])],
      fix: `take it out, and write "development", "test" or "production" in the variable ${variableOf(plugin.key, setting)}.`,
    };
    return { target: given.target, checked: { ok: false, problems: [problem] } };
  });

/**
 * In development, the host that holds when none is set, and what is wrong with one that is. In production an absent one
 * stays absent: nobody may listen at an address that the operator did not choose.
 */
export function withHost(
  chosen: ReadonlyMap<string, Chosen>,
  from: ReadonlyMap<string, Place>,
): { chosen: ReadonlyMap<string, Chosen>; problems: SettingsProblem[] } {
  const values: CoreValues = Object.fromEntries(
    [...chosen].flatMap(([setting, given]) => ("value" in given ? [[setting, given.value]] : [])),
  );
  const origins: Origins = Object.fromEntries(from);
  const { mode } = modeOf(values, origins);
  return {
    chosen:
      mode === "development" && !from.has("host") ? new Map([...chosen, ["host", { value: "127.0.0.1" }]]) : chosen,
    problems: isSafe(values, mode).map((problem) => ({ ...problem, plugins: [], where: [...problem.where] })),
  };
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

/** Whether one of these places says that the app runs in production. */
export const saysProduction = (all: readonly Given[]): boolean =>
  all.some(
    ({ target, checked }) =>
      target?.plugin.name === noPackage &&
      target.setting === "environment" &&
      checked.ok &&
      "value" in checked.chosen &&
      checked.chosen.value === "production",
  );

/** The problem without the framework among the plugins that it is about. */
export const withoutCore = (problem: SettingsProblem): SettingsProblem => ({
  ...problem,
  plugins: problem.plugins.filter((name) => name !== noPackage),
});
