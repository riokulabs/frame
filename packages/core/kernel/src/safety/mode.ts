// Whether an app runs in development (RFC 31 rules 1 and 4, RFC 26 rule 27).
import type { AppMode } from "@unpublished/contracts";

/** Settings under `core`. Absent: set nowhere. */
export interface CoreValues {
  readonly environment?: string;
  readonly databaseHost?: string;
  readonly databasePort?: number;
  readonly databaseName?: string;
  readonly controlDatabaseName?: string;
  readonly host?: string;
}

/** The variables, the file `.env`, the file of `APP_SETTINGS_FILE` and `app.config.json` (RFC 26 rule 28). */
export type Place = "variables" | ".env" | "settings file" | "app.config.json";
export type Origins = Readonly<Partial<Record<keyof CoreValues, Place>>>;

const target = ["databaseHost", "databasePort", "databaseName", "controlDatabaseName"] as const;

/** One of them says which database is meant. A port alone does not. */
const names = ["databaseHost", "databaseName", "controlDatabaseName"] as const;

export interface Mode {
  readonly mode: AppMode;
  readonly because?: string;
}

/**
 * Every doubt is production, because a wrong "development" would open an app on a server. `because` names the setting
 * that keeps the app from being in development, the first of the word, host, port and the names. It never holds a value.
 */
export function modeOf(core: CoreValues, from: Origins): Mode {
  const place = from.environment;
  // The files with `app.config.json` run on a server too.
  if (core.environment !== "development" || place === undefined || place === "app.config.json") {
    return { mode: "production", because: "environment" };
  }
  const isSet = (setting: keyof CoreValues) => core[setting] !== undefined || from[setting] !== undefined;
  if (!names.some(isSet)) {
    return { mode: "development" };
  }
  const because = target.find((setting) => isSet(setting) && from[setting] !== place);
  return because === undefined ? { mode: "development" } : { mode: "production", because };
}
