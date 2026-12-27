// Loads an app: its configuration, the resolution, and the keys, settings and code of its plugins (RFC 9 and 10).
import { realpath } from "node:fs/promises";
import { resolve as absolutePath, dirname, join } from "node:path";
import type {
  AppConfig,
  LoadedApp,
  LoadProblem,
  LockOutcome,
  LockProblem,
  PluginManifest,
  Resolution,
  ResolveProblem,
} from "@unpublished/contracts";
import { connect } from "../connect.ts";
import { lockProblemOf, updateLock, versionIn } from "../lock/lock.ts";
import { resolve, startOrder } from "../resolve/resolve.ts";
import { type Environment, type Followed, readSettings } from "../settings/settings.ts";
import { checkAddresses } from "./check-addresses.ts";
import { checkKeys } from "./check-keys.ts";
import { forgetSecrets, secretsOf } from "./holds-secret.ts";
import { type Loading, loadPlugins } from "./load-plugins.ts";
import { checkConfig, readConfig } from "./read-config.ts";
import { readManifests } from "./read-manifests.ts";

export { updateLock } from "../lock/lock.ts";
export { checkFile, type FileFault } from "./check-file.ts";
export { isModulePath } from "./check-keys.ts";
export { copyOf } from "./contributions.ts";
export { knownSecrets, secretsUnknown } from "./holds-secret.ts";
export { isLoadingCode, loadFiles } from "./load-plugins.ts";
export { packageFolder } from "./read-manifests.ts";
export { type OrdinaryRead, readOrdinary } from "./read-ordinary.ts";

interface Failed {
  ok: false;
  problems: (LoadProblem | ResolveProblem | LockProblem)[];
}
/** What an app is before any of its code runs. */
export interface ReadApp {
  readonly config: AppConfig;
  readonly resolution: Resolution;
  /** Sorted by the name of the package. */
  readonly plugins: readonly {
    readonly name: string;
    readonly key: string;
    readonly folder: string;
    readonly manifest: PluginManifest;
  }[];
}
export interface LoadOptions {
  /** What `readApp` gave for this app. Nothing of that is read again. Not together with `config` or `only`. */
  read?: ReadApp;
  /** The settings of the framework that this app cannot do without, by their names under `core`. */
  required?: readonly string[];
  /** For checks alone, as `only` is: in place of the file. Then no lock file is read either. */
  config?: AppConfig;
  /** Runs the code of these plugins and of no other. Everything before that covers the whole app. */
  only?: readonly string[];
  /**
   * With `false`, no variable, no `.env`, no file of `APP_SETTINGS_FILE` and no reference is read, and a setting without
   * a value is no problem (RFC 26 rule 18). No text of an error is shown then: it could hold a secret. Never for an app that starts: its plugins would not have their settings.
   */
  outside?: boolean;
  /** Follows the password of the account for migrations, if there is one, and not that of the app (RFC 26 rule 48). */
  forMigrations?: boolean;
  /** Called before the code of each plugin runs, so that somebody knows which one never ended (RFC 26 rule 23). */
  onLoad?: (next: Loading) => void;
  /**
   * Called with the mode before any code of a plugin runs, also if a setting has a problem (RFC 46 rule 14). Not called if
   * a file with settings cannot be read, or if the app fails before that.
   */
  onMode?: (mode: LoadedApp["mode"]) => void;
}
interface Loaded {
  readonly ok: true;
  readonly app: LoadedApp;
  readonly notFollowed: readonly string[];
  /**
   * Gets the secrets that the code of the app names, from the same variables and `.env` as those of the settings. From
   * then on, `holdsSecret` knows them.
   */
  follow(references: readonly string[]): Promise<ReadonlyMap<string, Followed>>;
}
interface UnlockedApp {
  ok: true;
  /** The full path of the folder of the app. */
  folder: string;
  config: AppConfig;
  resolution: Resolution;
  /** Sorted by the name of the package. */
  plugins: { name: string; key: string; folder: string; manifest: PluginManifest & Record<string, unknown> }[];
}

/** The packages of the framework share one version. It stands above this file, also if all of them were packed into one. */
async function frameworkVersion(): Promise<string> {
  for (let folder = import.meta.dirname; folder !== dirname(folder); folder = dirname(folder)) {
    const version = await versionIn(folder);
    if (version !== null) {
      return version;
    }
  }
  throw new Error("The framework is not installed completely: its package.json cannot be read.");
}

/** The app without its lock file, for whoever is about to write that with `updateLock`. No code of a plugin runs. */
export async function readUnlocked(appFolder: string, given?: AppConfig): Promise<UnlockedApp | Failed> {
  const folder = absolutePath(appFolder); // Once: the current folder may change between the steps.
  const read =
    given === undefined ? await readConfig(folder) : checkConfig(Buffer.from(JSON.stringify(given)), "app.config.json");
  if (!read.ok) {
    return read;
  }
  const { config } = read;
  const manifests = await readManifests(folder, config);
  const resolved = resolve(config, manifests, await frameworkVersion());
  if (!resolved.ok) {
    return resolved;
  }
  const plugins = [...manifests]
    .flatMap(([name, found]) =>
      found.ok
        ? [{ name, folder: found.folder, manifest: found.content as PluginManifest & Record<string, unknown> }]
        : [],
    )
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const problems = [...checkKeys(plugins), ...checkAddresses(plugins)];
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const checked = plugins.map((plugin) => ({ ...plugin, key: plugin.manifest.key }));
  return { ok: true, folder, config, resolution: resolved.resolution, plugins: checked };
}

/** The app before any of its code runs. For a check of some plugins, a lock file that does not fit is no obstacle. */
async function readFor(
  appFolder: string,
  { read, config: given, only }: LoadOptions,
): Promise<{ ok: true; app: ReadApp; lockProblem: LockProblem | undefined } | Failed> {
  if (read !== undefined) {
    if (given !== undefined || only !== undefined) {
      throw new TypeError("loadApp takes `read`, or `config` and `only`, and not both.");
    }
    return { ok: true, app: read, lockProblem: undefined };
  }
  const unlocked = await readUnlocked(appFolder, given);
  if (!unlocked.ok) {
    return unlocked;
  }
  const lockProblem = given === undefined ? await lockProblemOf(unlocked) : undefined;
  if (lockProblem !== undefined && only === undefined) {
    return { ok: false, problems: [lockProblem] };
  }
  const { config, resolution, plugins } = unlocked;
  return { ok: true, app: { config, resolution, plugins }, lockProblem };
}

/**
 * Gives an app that is what its lock file records, or every problem of the first step that has one. No code of a
 * plugin runs.
 */
export async function readApp(appFolder: string): Promise<{ ok: true; app: ReadApp } | Failed> {
  const outcome = await readFor(appFolder, {});
  return outcome.ok ? { ok: true, app: outcome.app } : outcome;
}

/** Writes `plugins.lock.json`, or gives every problem of the first step that has one. It runs no code of a plugin. */
export async function lockApp(appFolder: string): Promise<LockOutcome> {
  const unlocked = await readUnlocked(appFolder);
  return unlocked.ok ? updateLock(unlocked) : unlocked;
}

/**
 * Gives the whole app, or every problem of the first step that has one. No code of a plugin runs before the last step,
 * and none of an app that is not what its lock file records, except for a check (RFC 15 rule 25).
 *
 * With a problem, end the process: code that was loaded may still be running. No text of a problem may go into a reply
 * to a request. Never hand the app to a plugin: it gives the settings and secrets of every plugin.
 *
 * Without an `environment`, that of the process counts, and `.env` in the folder of the app behind it (RFC 26 rule 47).
 * With one, also with `process.env`, nobody reads `.env`.
 */
export async function loadApp(
  appFolder: string,
  environment?: Environment,
  options: LoadOptions = {},
): Promise<Loaded | Failed> {
  const folder = absolutePath(appFolder); // Before the code of a plugin can change the current folder.
  forgetSecrets(); // Those of an app that was loaded before.
  const { config: given, only, required = [], outside = true, forMigrations = false } = options;
  const outcome = await readFor(appFolder, options);
  if (!outcome.ok) {
    return outcome;
  }
  const { lockProblem } = outcome;
  const { config, resolution, plugins } = outcome.app;
  const envFile = environment === undefined ? { envFile: join(folder, ".env") } : {};
  const settled = await readSettings(
    {
      ...config,
      core: { required, isForCheck: only !== undefined, forMigrations },
      outside,
      ...envFile,
      onMode: options.onMode,
    },
    new Map(plugins.map(({ name, manifest }) => [name, manifest])),
    environment ?? process.env,
  );
  if (!settled.ok) {
    return settled;
  }
  const { holdsSecret, add } = secretsOf(plugins, settled); // Of the whole app, also with `only`.
  settled.telemetry.secrets.forEach(add);
  if (!outside) {
    forgetSecrets("not read"); // It has found none, but the code of a plugin can still know one.
  }
  const chosen = only === undefined ? plugins : plugins.filter(({ name }) => only.includes(name));
  const loaded = await loadPlugins(chosen, outside ? holdsSecret : undefined, undefined, options.onLoad);
  if (!loaded.ok) {
    return loaded;
  }
  const order = startOrder(
    plugins.map(({ name }) => name),
    resolution,
  );
  return {
    ok: true,
    notFollowed: settled.notFollowed,
    async follow(references) {
      const followed = await settled.follow(references);
      for (const outcome of followed.values()) {
        if (outcome.ok) {
          add(outcome.secret);
        }
      }
      return followed;
    },
    app: {
      config,
      resolution,
      plugins: plugins
        .flatMap(({ name, key, folder, manifest: { answers } }) => {
          const code = loaded.code.get(name);
          const entries = loaded.entries.get(name) ?? [];
          return code === undefined ? [] : [{ name, key, folder, code, entries, ...(answers && { answers }) }];
        })
        .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)),
      contextOf: connect(resolution, loaded.code, settled.settings),
      core: settled.core,
      mode: settled.mode,
      settingsMark: settled.mark,
      ...(settled.telemetry.settings && { telemetry: settled.telemetry.settings }),
      folder: await realpath(folder),
      holdsSecret,
      ...(only === undefined ? {} : { only: [...only] }),
      ...(only === undefined || given !== undefined ? {} : { lock: lockProblem ?? "fits" }),
    },
  };
}
