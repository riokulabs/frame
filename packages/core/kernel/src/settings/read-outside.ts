// The places of settings outside the app: the variables, `.env` and the file of `APP_SETTINGS_FILE` (RFC 26 rules 28 and 47).
import type { Place } from "../safety/safety.ts";
import { shownPath } from "../shown.ts";
import type { KnownPlugin } from "./check-given.ts";
import { checkPlaces, type Given } from "./check-places.ts";
import { saysProduction } from "./core-settings.ts";
import { type EnvFile, noEnvFile, readEnvFile } from "./env-file.ts";
import { type Environment, readEnvironment } from "./environment.ts";
import { readSettingsFile } from "./settings-file.ts";

/** Each given one, and behind it what `.env` says of the others (RFC 26 rule 47). */
function joined(given: Environment, { variables, faults }: EnvFile) {
  const own = Object.entries(given).filter(([, value]) => value !== undefined);
  const names = new Set(own.map(([name]) => name));
  return {
    variables: Object.fromEntries([...Object.entries(variables), ...own]),
    faults: new Map([...faults].filter(([name]) => !names.has(name))),
  };
}

/** What stands outside the app, the first place first. Each file is read once. */
export async function readOutside(
  given: Environment,
  envFile: string | undefined,
  { plugins, unchecked }: { plugins: readonly KnownPlugin[]; unchecked: readonly string[] },
  milliseconds: number,
) {
  const path = given.APP_SETTINGS_FILE;
  const file = path === undefined ? undefined : await readSettingsFile(path, milliseconds);
  const fromFile = file?.ok ? checkPlaces(file.content, `${shownPath(path ?? "")}: `, plugins, unchecked, true) : [];
  const fromVariables = readEnvironment({ from: "environment", variables: given }, plugins, unchecked);
  // A broken file could say `production` too.
  const isRead = file?.ok !== false && !saysProduction([...fromVariables, ...fromFile]);
  const ofApp = envFile !== undefined && isRead ? await readEnvFile(envFile, milliseconds) : noEnvFile;
  const places: readonly (readonly [Place, readonly Given[]])[] = [
    ["variables", fromVariables],
    [".env", readEnvironment({ from: ".env", ...ofApp }, plugins, unchecked)],
    ["settings file", fromFile],
  ];
  return {
    places,
    broken: [...(file?.ok === false ? [file.problem] : []), ...ofApp.problems],
    ...joined(given, ofApp),
  };
}
