// The settings of the framework itself, which stand under the key `core` beside those of the plugins (RFC 20 rules 27 to 33).
import type { KnownPlugin } from "./check-given.ts";
import type { Statement } from "./check-statement.ts";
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

const properties: Statement["properties"] = {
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
};

/** No package has this name, so nothing takes the framework for a plugin. */
const noPackage = "";

/** The framework as something that takes settings. */
export const coreWith = (required: readonly string[] = []): KnownPlugin => ({
  ...{ name: noPackage, key: "core", properties, required },
});

/** The problem without the framework among the plugins that it is about. */
export const withoutCore = (problem: SettingsProblem): SettingsProblem => ({
  ...problem,
  plugins: problem.plugins.filter((name) => name !== noPackage),
});
