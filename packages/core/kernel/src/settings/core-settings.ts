// The settings of the framework itself, which stand under the key `core` beside those of the plugins (RFC 20 rules 27 to 33).
// Those for requests: RFC 36 rules 10 and 14. `signUp`: RFC 45 rule 4.
import { shownSteps } from "../shown.ts";
import type { KnownPlugin } from "./check-given.ts";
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

/** Each part begins and ends with a letter or a digit, and has at most 63 characters. */
const workspaceHost = {
  pattern: /^\*(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/,
  described: '"*." and the name of a host, such as "*.example.com": small letters, digits and hyphens, and no port',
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

/** The problem without the framework among the plugins that it is about. */
export const withoutCore = (problem: SettingsProblem): SettingsProblem => ({
  ...problem,
  plugins: problem.plugins.filter((name) => name !== noPackage),
});
