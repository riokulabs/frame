// The settings of plugins and of the framework (RFC 10 and RFC 20): what the rest of the package may use from this folder.
import type { PluginManifest, Settings, TelemetrySettings } from "@unpublished/contracts";
import { type Mode, modeOf, type Place } from "../safety/safety.ts";
import { shownSteps } from "../shown.ts";
import type { Chosen, KnownPlugin } from "./check-given.ts";
import { checkPlaces, type Given } from "./check-places.ts";
import { checkStatement } from "./check-statement.ts";
import {
  type CoreRequest,
  coreWith,
  filesOfDeveloper,
  keptTooLong,
  neededForMany,
  onlyInDevelopment,
  risksOf,
  unusedPassword,
  withHost,
  withoutCore,
  withoutOutside,
  withTls,
} from "./core-settings.ts";
import { type Environment, variableOf } from "./environment.ts";

import { type Followed, followReferences } from "./follow-reference.ts";
import { markOf } from "./mark.ts";
import { createSettings } from "./plugin-settings.ts";
import type { SettingsProblem } from "./problem.ts";
import { readOutside } from "./read-outside.ts";
import { readTelemetry, type TelemetryRead } from "./telemetry.ts";

export { isSecretReference } from "./check-given.ts";
export { checkStatement, type Statement } from "./check-statement.ts";
export { coreWith } from "./core-settings.ts";
export { type Network, plainAddress, readNetwork } from "./network.ts";
export { noSettings } from "./plugin-settings.ts";
export type { Environment, Followed };
export { readTelemetry, variableOf };

/** `settings` has every plugin, by the name of its package, and never those of the framework. */
export type SettingsRead =
  | {
      ok: true;
      settings: ReadonlyMap<string, Settings>;
      core: Settings;
      mode: Mode;
      mark: string;
      /** Where what the app measures goes, and each secret in these variables. */
      telemetry: Pick<TelemetryRead, "settings" | "secrets">;
      /** Each secret whose reference nobody followed, such as `settings["core"]["databaseMigrationPassword"]`. */
      notFollowed: string[];
      /** Gets more secrets, from the same variables. With `outside: false` it finds nothing, and says nothing of them. */
      follow: (references: readonly string[]) => Promise<ReadonlyMap<string, Followed>>;
    }
  | { ok: false; problems: SettingsProblem[] };

type CoreOutcome = { ok: true; core: Settings } | { ok: false; problems: SettingsProblem[] };
/**
 * Those of the framework alone, without a value for a secret. `follow` gives them again with the secrets of these names, from
 * what was read here: a file that changed since then cannot send a password to another host (RFC 26 rule 28).
 */
export type CoreRead =
  | {
      ok: true;
      core: Settings;
      mode: Mode;
      /** Whether somebody has set it. Otherwise it has its usual value, or none. */
      isSet: (name: string) => boolean;
      follow: (names: readonly string[]) => Promise<CoreOutcome>;
      /** Where the traces of a command go. Nothing if nobody has set an address, or a wrong one: the app says that at its start. */
      telemetry?: TelemetrySettings;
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

export interface NeededVariable {
  readonly name: string;
  readonly isSecret: boolean;
}

/**
 * The variables without which this app does not start, because `app.config.json` does not give the setting and it has no
 * default. Only their names, and whether each is for a secret, which takes a reference and never the secret itself. It
 * reads nothing from outside, and no code of the app or a plugin runs.
 */
export function neededVariables(
  settings: Readonly<Record<string, unknown>>,
  manifests: ReadonlyMap<string, PluginManifest>,
):
  | { readonly ok: true; readonly needed: readonly NeededVariable[] }
  | { readonly ok: false; problems: SettingsProblem[] } {
  const { plugins, unchecked, problems } = checkManifests(manifests);
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const framework = coreWith();
  const given = checkPlaces(settings, inConfig, [...plugins, framework], unchecked, false);
  const needed = [...plugins, framework].flatMap((plugin) => {
    const { chosen, missing } = choose(plugin, [["app.config.json", given]]);
    // The database stands in .env already. One with many companies needs another for the list of them.
    const all = plugin === framework ? neededForMany(chosen).missing : missing;
    return all.flatMap((name): NeededVariable[] => {
      const { onlyInConfig, secret } = plugin.properties[name] ?? {};
      return onlyInConfig ? [] : [{ name: variableOf(plugin.key, name), isSecret: secret === true }];
    });
  });
  return { ok: true, needed: needed.sort((a, b) => (a.name < b.name ? -1 : 1)) };
}

interface Settled extends Pick<ReturnType<typeof choose>, "plugin" | "missing" | "from"> {
  readonly chosen: ReadonlyMap<string, Chosen>;
  /** Only the framework has one. */
  readonly mode?: Mode;
  /** The setting whose reference is not followed. */
  readonly unused?: string | undefined;
  /** What is wrong only beside another setting, by the names. */
  readonly wrong?: ReadonlyMap<string, SettingsProblem>;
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
  const many = neededForMany(one.chosen);
  const all = [...one.missing, ...many.missing, ...(isStart ? missing : [])];
  return {
    ...one,
    ...found,
    unused,
    wrong: new Map([...many.wrong, ...keptTooLong(one.chosen), ...onlyInDevelopment(one.chosen, found.mode)]),
    missing: outside ? all : [],
  };
}

const referencesIn = ({ chosen, unused }: Settled): string[] =>
  [...chosen].flatMap(([setting, given]) => ("value" in given || setting === unused ? [] : given.reference));

/** A check knows no secret of the framework and no server, so of it only the host in development is asked. */
const risksIn = (
  { mode, ...one }: Settled,
  values: ReadonlyMap<string, { value: unknown }>,
  { isStart, ofDeveloper }: { isStart: boolean; ofDeveloper: ReadonlySet<Place> },
) =>
  mode !== undefined && (isStart || mode.mode === "development") ? risksOf({ ...one, mode }, values, ofDeveloper) : [];

/** The values of one plugin, and by the names of its settings what is missing. */
function finish(
  { plugin, chosen, missing, unused, wrong = new Map() }: Settled,
  followed: ReadonlyMap<string, Followed>,
) {
  const values = new Map<string, { value: unknown }>();
  const problems = new Map([
    ...missing.map((setting) => [setting, missingProblem(plugin, setting)] as const),
    ...wrong,
  ]);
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

/**
 * Reads the settings of every plugin in `manifests`, whose keys are checked already, and those of the framework if they
 * are asked for. `envFile` is the path of `.env`, if it may be read. With `outside: false` only `settings` counts, and what
 * has no value there is no problem (RFC 26 rule 18). `onMode` gets the mode, if it is known, also when there is a problem.
 */
export async function readSettings(
  {
    settings = {},
    core,
    outside = true,
    envFile,
    onMode,
  }: {
    settings?: Readonly<Record<string, unknown>>;
    core?: CoreRequest;
    outside?: boolean;
    envFile?: string;
    onMode?: ((mode: Mode) => void) | undefined;
  },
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
  const fromConfig = withoutOutside(checkPlaces(settings, inConfig, plugins, unchecked, false), inConfig);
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
  // Nobody can sign up while the tables are changed.
  const ofDeveloper = core?.forMigrations ? new Set<Place>() : filesOfDeveloper(places);
  const risks = chosen.flatMap((one) => risksIn(one, ofFramework, { isStart, ofDeveloper }));
  const ofTelemetry = readTelemetry(outside ? variables.variables : {}, ofFramework.get("telemetry")?.value !== false);
  const found = [
    ...problems,
    ...(isStart ? ofTelemetry.problems : []),
    ...broken,
    ...[...fromConfig, ...places.toReversed().flatMap(([, all]) => all)].flatMap(({ checked }) =>
      checked.ok ? [] : checked.problems,
    ),
    // For the same reason nothing is called missing then (rule 26).
    ...(isFileBroken ? [] : [...last, ...risks]),
  ];
  // Without the settings of the framework, nobody said "development".
  const mode = chosen.find(({ plugin }) => plugin === framework)?.mode ?? modeOf({}, {});
  if (!isFileBroken) {
    onMode?.(mode); // A broken file might have named another database.
  }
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
    follow: (more) => followReferences(outside ? more : [], variables, milliseconds),
    telemetry: { settings: ofTelemetry.settings, secrets: ofTelemetry.secrets },
    mode,
    mark: markOf(finished.map(({ plugin: { key }, counted }) => ({ key, values: counted }))),
  };
}

/** Also with a setting that the framework does not have: a wrong letter could hide the host that somebody meant. */
const isOfCore = ({ target, checked }: Given): boolean =>
  target !== undefined || (!checked.ok && checked.problems.some(({ plugins }) => plugins.length > 0));

function coreOf(
  one: Settled,
  followed: ReadonlyMap<string, Followed>,
  others: readonly SettingsProblem[],
): CoreOutcome {
  const { values, problems } = finish(one, followed);
  const all = [...others, ...problems].map(withoutCore);
  return all.length > 0
    ? { ok: false, problems: all }
    : { ok: true, core: createSettings({ ...one.plugin, name: one.plugin.key }, values) };
}

/**
 * The settings of the framework and the mode, without looking at a plugin (RFC 26 rule 28). `settings` is what the
 * configuration has. Another word for `environment` from outside is no problem here: it counts as production (rule 27).
 */
export async function readCore(
  {
    settings = {},
    envFile,
    ...core
  }: Pick<CoreRequest, "required" | "forMigrations"> & {
    settings?: Readonly<Record<string, unknown>>;
    envFile: string;
  },
  given: Environment,
  milliseconds = longestWait,
): Promise<CoreRead> {
  const framework = coreWith(core.required);
  const known = { plugins: [framework], unchecked: [] };
  const { places, broken, ...variables } = await readOutside(given, envFile, known, milliseconds);
  const fromConfig = withoutOutside(checkPlaces(settings, inConfig, [framework], [], false), inConfig);
  const chosen = choose(framework, [...places, ["app.config.json", fromConfig]]);
  const one = settle(chosen, { core: { ...core, isForCheck: true }, outside: true, isStart: false });
  const fromOutside = places.toReversed().flatMap(([, all]) => all);
  const wrong = [...fromConfig, ...fromOutside.filter(({ target }) => target?.setting !== "environment")]
    .filter(isOfCore)
    .flatMap(({ checked }) => (checked.ok ? [] : checked.problems));
  // What a broken file holds is not known, so nothing is called missing then.
  const read = coreOf(broken.length > 0 ? { ...one, missing: [] } : one, new Map(), [...broken, ...wrong]);
  const follow = async (names: readonly string[]) => {
    const asked = new Map([...one.chosen].filter(([name, value]) => "value" in value || names.includes(name)));
    const some = { ...one, chosen: asked };
    return coreOf(some, await followReferences(referencesIn(some), variables, milliseconds), []);
  };
  const isSet = (name: string) => one.from.has(name);
  if (!read.ok) {
    return read;
  }
  const { settings: telemetry } = readTelemetry(variables.variables, read.core.get<boolean>("telemetry"));
  return { ...read, mode: one.mode ?? { mode: "production" }, isSet, follow, ...(telemetry && { telemetry }) };
}
