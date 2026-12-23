// The settings of plugins (RFC 10): what the rest of the package may use from this folder.
import type { PluginManifest, Settings } from "@unpublished/contracts";
import { shownPath, shownSteps } from "../shown.ts";
import type { Chosen, KnownPlugin } from "./check-given.ts";
import { checkPlaces, type Given } from "./check-places.ts";
import { checkStatement } from "./check-statement.ts";
import { type Environment, readEnvironment, variableOf } from "./environment.ts";
import { type Followed, followReferences } from "./follow-reference.ts";
import { markOf } from "./mark.ts";
import { createSettings } from "./plugin-settings.ts";
import type { SettingsProblem } from "./problem.ts";
import { readSettingsFile } from "./settings-file.ts";

export { checkStatement, type Statement } from "./check-statement.ts";
export { noSettings } from "./plugin-settings.ts";
export type { Environment };

/** `settings` has every plugin, by the name of its package. */
export type SettingsRead =
  { ok: true; settings: ReadonlyMap<string, Settings>; mark: string } | { ok: false; problems: SettingsProblem[] };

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
  return { plugin, chosen, missing };
}

const missingProblem = ({ name, key }: KnownPlugin, setting: string): SettingsProblem => ({
  code: "settings.missing",
  plugins: [name],
  message: `${key} needs the setting "${setting}", and it has no value.`,
  where: [inConfig + shownSteps([key, setting])],
  fix: `write it there, or in the variable ${variableOf(key, setting)}.`,
});

/** The values of one plugin, and by the names of its settings what is missing. */
function finish({ plugin, chosen, missing }: ReturnType<typeof choose>, followed: ReadonlyMap<string, Followed>) {
  const values = new Map<string, { value: unknown }>();
  const problems = new Map(missing.map((setting) => [setting, missingProblem(plugin, setting)]));
  for (const [setting, given] of chosen) {
    if ("value" in given) {
      values.set(setting, given);
      continue;
    }
    const outcome = followed.get(given.reference);
    if (outcome?.ok) {
      values.set(setting, { value: outcome.secret });
    } else if (outcome !== undefined) {
      problems.set(setting, {
        code: "settings.secret_missing",
        plugins: [plugin.name],
        message: `${plugin.key} does not get its secret "${setting}": ${outcome.reason}.`,
        where: [given.where],
        fix: outcome.fix,
      });
    }
  }
  const sorted = [...problems].sort(([a], [b]) => (a < b ? -1 : 1));
  return { plugin, values, problems: sorted.map(([, problem]) => problem) };
}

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
  const chosen = plugins.map((plugin) => choose(plugin, [fromEnvironment, fromFile, fromConfig]));
  // What a broken file holds is not known: it might have named another reference (rule 28).
  const references = isFileBroken
    ? []
    : chosen.flatMap((plugin) =>
        [...plugin.chosen.values()].flatMap((given) => ("value" in given ? [] : given.reference)),
      );
  const followed = await followReferences(references, environment, milliseconds);
  const finished = chosen.map((plugin) => finish(plugin, followed));
  const last = finished.toSorted((a, b) => (a.plugin.key < b.plugin.key ? -1 : 1)).flatMap((plugin) => plugin.problems);
  const found = [
    ...problems,
    ...(isFileBroken ? [file.problem] : []),
    ...[...fromConfig, ...fromFile, ...fromEnvironment].flatMap(({ checked }) => (checked.ok ? [] : checked.problems)),
    // For the same reason nothing is called missing then (rule 26).
    ...(isFileBroken ? [] : last),
  ];
  if (found.length > 0) {
    return { ok: false, problems: found };
  }
  return {
    ok: true,
    settings: new Map(finished.map(({ plugin, values }) => [plugin.name, createSettings(plugin, values)])),
    mark: markOf(finished.map(({ plugin: { key }, values }) => ({ key, values }))),
  };
}
