// The settings of plugins (RFC 10): what the rest of the package may use from this folder.
import type { PluginManifest } from "@unpublished/contracts";
import { shownPath, shownSteps } from "../shown.ts";
import type { Chosen, KnownPlugin } from "./check-given.ts";
import { checkPlaces, type Given } from "./check-places.ts";
import { checkStatement } from "./check-statement.ts";
import { type Environment, readEnvironment, variableOf } from "./environment.ts";
import type { SettingsProblem } from "./problem.ts";
import { readSettingsFile } from "./settings-file.ts";

export { checkStatement, type Statement } from "./check-statement.ts";
export type { Chosen, Environment, SettingsProblem };

/** For each plugin, by the name of its package, what was chosen for each of its settings that has a value. */
export type SettingsRead =
  { ok: true; chosen: ReadonlyMap<string, ReadonlyMap<string, Chosen>> } | { ok: false; problems: SettingsProblem[] };

const inConfig = "app.config.json: settings";
const longestWait = 10_000;

function checkManifests(manifests: ReadonlyMap<string, PluginManifest>) {
  const plugins: KnownPlugin[] = [];
  const unchecked: string[] = [];
  const problems: SettingsProblem[] = [];
  for (const [name, { key, settings }] of [...manifests].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const outcome = checkStatement(name, settings);
    if (outcome.ok) {
      plugins.push({ name, key, ...outcome.statement });
    } else {
      unchecked.push(key);
      problems.push(...outcome.problems);
    }
  }
  return { plugins, unchecked, problems };
}

/** What `places` give for the settings of `plugin`, the first one first (rule 15). A wrong value counts as one too. */
function choose(plugin: KnownPlugin, places: readonly (readonly Given[])[]) {
  const chosen = new Map<string, Chosen>();
  const missing: string[] = [];
  for (const [setting, stated] of Object.entries(plugin.properties)) {
    const [winner] = places
      .map((place) => place.find(({ target }) => target?.plugin === plugin && target.setting === setting))
      .filter((given) => given !== undefined);
    if (winner !== undefined) {
      if (winner.checked.ok) {
        chosen.set(setting, winner.checked.chosen);
      }
    } else if (stated.secret === undefined && stated.default !== undefined) {
      chosen.set(setting, { value: stated.default });
    } else if (plugin.required.includes(setting)) {
      missing.push(setting);
    }
  }
  return { chosen, missing: missing.sort((a, b) => (a < b ? -1 : 1)) };
}

const missingProblem = ({ name, key }: KnownPlugin, setting: string): SettingsProblem => ({
  code: "settings.missing",
  plugins: [name],
  message: `${key} needs the setting "${setting}", and it has no value.`,
  where: [inConfig + shownSteps([key, setting])],
  fix: `write it there, or in the variable ${variableOf(key, setting)}.`,
});

/** Reads the settings of every plugin in `manifests`, whose keys are checked already. */
export async function readSettings(
  { settings = {} }: { settings?: Readonly<Record<string, unknown>> },
  manifests: ReadonlyMap<string, PluginManifest>,
  environment: Environment,
  milliseconds = longestWait,
): Promise<SettingsRead> {
  const { plugins, unchecked, problems } = checkManifests(manifests);
  const path = environment.APP_SETTINGS_FILE;
  const file = path === undefined ? undefined : await readSettingsFile(path, milliseconds);
  const isFileBroken = file !== undefined && !file.ok;
  const fromConfig = checkPlaces(settings, inConfig, plugins, unchecked, false);
  const fromFile = file?.ok ? checkPlaces(file.content, `${shownPath(path ?? "")}: `, plugins, unchecked, true) : [];
  const fromEnvironment = readEnvironment(environment, plugins, unchecked);
  const all = plugins.map((plugin) => ({ plugin, ...choose(plugin, [fromEnvironment, fromFile, fromConfig]) }));
  const missing = all
    .toSorted((a, b) => (a.plugin.key < b.plugin.key ? -1 : 1))
    .flatMap(({ plugin, missing }) => missing.map((setting) => missingProblem(plugin, setting)));
  const found = [
    ...problems,
    ...(isFileBroken ? [file.problem] : []),
    ...[...fromConfig, ...fromFile, ...fromEnvironment].flatMap(({ checked }) => (checked.ok ? [] : checked.problems)),
    // What a broken file holds is not known, so nothing is called missing then (rule 26).
    ...(isFileBroken ? [] : missing),
  ];
  return found.length > 0
    ? { ok: false, problems: found }
    : { ok: true, chosen: new Map(all.map(({ plugin, chosen }) => [plugin.name, chosen])) };
}
