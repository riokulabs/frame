// The settings of plugins and of the framework (RFC 10 and RFC 20): what the rest of the package may use from this folder.
import type { PluginManifest, Settings } from "@unpublished/contracts";
import { type Mode, modeOf, type Place } from "../safety/safety.ts";
import { shownPath, shownSteps } from "../shown.ts";
import type { Chosen, KnownPlugin } from "./check-given.ts";
import { checkPlaces, type Given } from "./check-places.ts";
import { checkStatement } from "./check-statement.ts";
import {
  type CoreRequest,
  coreWith,
  risksOf,
  saysProduction,
  unusedPassword,
  withHost,
  withoutCore,
  withoutEnvironment,
  withTls,
} from "./core-settings.ts";
import { type EnvFile, noEnvFile, readEnvFile } from "./env-file.ts";
import { type Environment, readEnvironment, variableOf } from "./environment.ts";
import { type Followed, followReferences } from "./follow-reference.ts";
import { markOf } from "./mark.ts";
import { createSettings } from "./plugin-settings.ts";
import type { SettingsProblem } from "./problem.ts";
import { readSettingsFile } from "./settings-file.ts";

export { checkStatement, type Statement } from "./check-statement.ts";
export { coreWith } from "./core-settings.ts";
export { noSettings } from "./plugin-settings.ts";
export type { Environment };

/** `settings` has every plugin, by the name of its package, and never those of the framework. */
export type SettingsRead =
  | {
      ok: true;
      settings: ReadonlyMap<string, Settings>;
      core: Settings;
      mode: Mode;
      mark: string;
      /** Each secret whose reference nobody followed, such as `settings["core"]["databaseMigrationPassword"]`. */
      notFollowed: string[];
    }
  | { ok: false; problems: SettingsProblem[] };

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

/**
 * What `places` give for the settings of `plugin`, the first one first (rule 15). A wrong value counts as one too. `from`
 * has the place of each that is set.
 */
function choose(plugin: KnownPlugin, places: readonly (readonly [Place, readonly Given[]])[]) {
  const chosen = new Map<string, Chosen>();
  const from = new Map<string, Place>();
  const missing: string[] = [];
  for (const [setting, stated] of Object.entries(plugin.properties)) {
    const [winner] = places
      .map(([place, all]) => ({
        place,
        given: all.find(({ target }) => target?.plugin === plugin && target.setting === setting),
      }))
      .flatMap(({ place, given }) => (given === undefined ? [] : [{ place, ...given }]));
    if (winner !== undefined) {
      from.set(setting, winner.place);
      if (winner.checked.ok) {
        chosen.set(setting, winner.checked.chosen);
      }
    } else if (stated.secret === undefined && stated.default !== undefined) {
      chosen.set(setting, { value: stated.default });
    } else if (plugin.required.includes(setting)) {
      missing.push(setting);
    }
  }
  return { plugin, chosen, missing, from };
}

const missingProblem = ({ name, key, properties }: KnownPlugin, setting: string): SettingsProblem => ({
  code: "settings.missing",
  plugins: [name],
  message: `${key} needs the setting "${setting}", and it has no value.`,
  where: [inConfig + shownSteps([key, setting])],
  fix: properties[setting]?.onlyInConfig
    ? "write it there."
    : `write it there, or in the variable ${variableOf(key, setting)}.`,
});

interface Settled extends Pick<ReturnType<typeof choose>, "plugin" | "missing" | "from"> {
  readonly chosen: ReadonlyMap<string, Chosen>;
  /** Only the framework has one. */
  readonly mode?: Mode;
  /** The setting whose reference is not followed. */
  readonly unused?: string | undefined;
}

/** With nothing from outside, nothing is missing. Only an app that starts needs a host (RFC 47 rule 3). */
function settle(
  one: ReturnType<typeof choose>,
  { core, outside, isStart }: { core: CoreRequest | undefined; outside: boolean; isStart: boolean },
): Settled {
  if (core === undefined) {
    return outside ? one : { ...one, missing: [] };
  }
  const { missing, ...found } = withHost(withTls(one.chosen, one.from), one.from);
  const unused = unusedPassword(one.chosen, core.forMigrations === true);
  return { ...one, ...found, unused, missing: outside ? [...one.missing, ...(isStart ? missing : [])] : [] };
}

const referencesIn = ({ chosen, unused }: Settled): string[] =>
  [...chosen].flatMap(([setting, given]) => ("value" in given || setting === unused ? [] : given.reference));

/** A check knows no secret of the framework and no server, so of it only the host in development is asked. */
const risksIn = ({ mode, ...one }: Settled, values: ReadonlyMap<string, { value: unknown }>, isStart: boolean) =>
  mode !== undefined && (isStart || mode.mode === "development") ? risksOf({ ...one, mode }, values) : [];

/** The values of one plugin, and by the names of its settings what is missing. */
function finish({ plugin, chosen, missing, unused }: Settled, followed: ReadonlyMap<string, Followed>) {
  const values = new Map<string, { value: unknown }>();
  const problems = new Map(missing.map((setting) => [setting, missingProblem(plugin, setting)]));
  for (const [setting, given] of chosen) {
    if ("value" in given) {
      values.set(setting, given);
      continue;
    }
    const outcome = setting === unused ? undefined : followed.get(given.reference);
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
  // Without a problem, only a secret that nobody followed has no value here. It is set, and the mark says only that.
  const counted = new Map([...chosen.keys()].map((setting) => [setting, values.get(setting) ?? { value: true }]));
  const notFollowed = [...chosen.keys()]
    .filter((setting) => !values.has(setting) && !problems.has(setting))
    .map((setting) => `settings${shownSteps([plugin.key, setting])}`);
  return { plugin, values, counted, notFollowed, problems: sorted.map(([, problem]) => problem) };
}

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
async function readOutside(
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

/**
 * Reads the settings of every plugin in `manifests`, whose keys are checked already, and those of the framework if they
 * are asked for. `envFile` is the path of `.env`, if it may be read. With `outside: false` only `settings` counts, and what
 * has no value there is no problem (RFC 26 rule 18).
 */
export async function readSettings(
  {
    settings = {},
    core,
    outside = true,
    envFile,
  }: { settings?: Readonly<Record<string, unknown>>; core?: CoreRequest; outside?: boolean; envFile?: string },
  manifests: ReadonlyMap<string, PluginManifest>,
  given: Environment,
  milliseconds = longestWait,
): Promise<SettingsRead> {
  const { plugins: fromManifests, unchecked, problems } = checkManifests(manifests);
  const framework = coreWith(core?.required);
  const plugins = core === undefined ? fromManifests : [...fromManifests, framework];
  const isFollowed = (plugin: KnownPlugin) => outside && (plugin !== framework || core?.isForCheck === false);
  const known = { plugins, unchecked };
  const { places, broken, ...variables } = await (outside
    ? readOutside(given, envFile, known, milliseconds)
    : readOutside({}, undefined, known, milliseconds));
  const isFileBroken = broken.length > 0;
  const fromConfig = withoutEnvironment(checkPlaces(settings, inConfig, plugins, unchecked, false), inConfig);
  const isStart = outside && core?.isForCheck === false;
  const chosen = plugins
    .map((plugin) => choose(plugin, [...places, ["app.config.json", fromConfig]]))
    .map((one) => settle(one, { core: one.plugin === framework ? core : undefined, outside, isStart }));
  // What a broken file holds is not known: it might have named another reference (rule 28).
  const references = isFileBroken ? [] : chosen.filter(({ plugin }) => isFollowed(plugin)).flatMap(referencesIn);
  const followed = await followReferences(references, variables, milliseconds);
  const finished = chosen.map((one) => finish(one, isFollowed(one.plugin) ? followed : new Map()));
  const last = finished.toSorted((a, b) => (a.plugin.key < b.plugin.key ? -1 : 1)).flatMap((plugin) => plugin.problems);
  const ofFramework = finished.find(({ plugin }) => plugin === framework)?.values ?? new Map();
  const risks = chosen.flatMap((one) => risksIn(one, ofFramework, isStart));
  const found = [
    ...problems,
    ...broken,
    ...[...fromConfig, ...places.toReversed().flatMap(([, all]) => all)].flatMap(({ checked }) =>
      checked.ok ? [] : checked.problems,
    ),
    // For the same reason nothing is called missing then (rule 26).
    ...(isFileBroken ? [] : [...last, ...risks]),
  ];
  if (found.length > 0) {
    return { ok: false, problems: found.map(withoutCore) };
  }
  return {
    ok: true,
    settings: new Map(
      finished
        .filter(({ plugin }) => plugin !== framework)
        .map(({ plugin, values }) => [plugin.name, createSettings(plugin, values)]),
    ),
    core: createSettings({ ...framework, name: framework.key }, ofFramework),
    notFollowed: finished.flatMap((one) => one.notFollowed),
    // Without the settings of the framework, nobody said "development".
    mode: chosen.find(({ plugin }) => plugin === framework)?.mode ?? modeOf({}, {}),
    mark: markOf(finished.map(({ plugin: { key }, counted }) => ({ key, values: counted }))),
  };
}
