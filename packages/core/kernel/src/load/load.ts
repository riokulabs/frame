// Loads an app: its configuration, the resolution, and the keys, settings and code of its plugins (RFC 9 and 10).
import { resolve as absolutePath } from "node:path";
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
import { lockProblemOf, updateLock } from "../lock/lock.ts";
import { resolve, startOrder } from "../resolve/resolve.ts";
import { type Environment, readSettings } from "../settings/settings.ts";
import { checkKeys } from "./check-keys.ts";
import { loadPlugins } from "./load-plugins.ts";
import { checkConfig, readConfig } from "./read-config.ts";
import { readManifests } from "./read-manifests.ts";

export { isLoadingCode } from "./load-plugins.ts";

interface Failed {
  ok: false;
  problems: (LoadProblem | ResolveProblem | LockProblem)[];
}
interface CheckedApp {
  ok: true;
  /** The full path of the folder of the app. */
  folder: string;
  config: AppConfig;
  resolution: Resolution;
  /** Sorted by the name of the package. */
  plugins: { name: string; folder: string; manifest: PluginManifest & Record<string, unknown> }[];
}

export interface LoadOptions {
  /** The settings of the framework that this app cannot do without, by their names under `core`. */
  required?: readonly string[];
  /** For checks alone, as `only` is: in place of the file. Then no lock file is read either. */
  config?: AppConfig;
  /** Runs the code of these plugins and of no other. Everything before that covers the whole app. */
  only?: readonly string[];
}

/** The steps before any code of a plugin runs. Loading and locking an app both begin with them. */
async function checkApp(appFolder: string, given?: AppConfig): Promise<CheckedApp | Failed> {
  const folder = absolutePath(appFolder); // Once: the current folder may change between the steps.
  const read =
    given === undefined ? await readConfig(folder) : checkConfig(Buffer.from(JSON.stringify(given)), "app.config.json");
  if (!read.ok) {
    return read;
  }
  const { config } = read;
  const manifests = await readManifests(folder, config);
  const resolved = resolve(config, manifests);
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
  const problems = checkKeys(plugins);
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, folder, config, resolution: resolved.resolution, plugins };
}

/** Writes `plugins.lock.json`, or gives every problem of the first step that has one. It runs no code of a plugin. */
export async function lockApp(appFolder: string): Promise<LockOutcome> {
  const checked = await checkApp(appFolder);
  return checked.ok ? updateLock(checked) : checked;
}

/**
 * Gives the whole app, or every problem of the first step that has one. No code of a plugin runs before the last step,
 * and none of an app that is not what its lock file records, except for a check (RFC 15 rule 25).
 *
 * With a problem, end the process: code that was loaded may still be running. No text of a problem may go into a reply
 * to a request. Never hand the app to a plugin: it gives the settings and secrets of every plugin.
 */
export async function loadApp(
  appFolder: string,
  environment: Environment = process.env,
  { config: given, only, required = [] }: LoadOptions = {},
): Promise<{ ok: true; app: LoadedApp } | Failed> {
  const checked = await checkApp(appFolder, given);
  if (!checked.ok) {
    return checked;
  }
  const lockProblem = given === undefined ? await lockProblemOf(checked) : undefined;
  if (lockProblem !== undefined && only === undefined) {
    return { ok: false, problems: [lockProblem] };
  }
  const { config, resolution, plugins } = checked;
  const settled = await readSettings(
    { ...config, core: { required, isForCheck: only !== undefined } },
    new Map(plugins.map(({ name, manifest }) => [name, manifest])),
    environment,
  );
  if (!settled.ok) {
    return settled;
  }
  const loaded = await loadPlugins(only === undefined ? plugins : plugins.filter(({ name }) => only.includes(name)));
  if (!loaded.ok) {
    return loaded;
  }
  const order = startOrder(
    plugins.map(({ name }) => name),
    resolution,
  );
  return {
    ok: true,
    app: {
      config,
      resolution,
      plugins: plugins
        .flatMap(({ name, folder, manifest }) => {
          const code = loaded.code.get(name);
          return code === undefined ? [] : [{ name, key: manifest.key, folder, code }];
        })
        .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)),
      contextOf: connect(resolution, loaded.code, settled.settings),
      core: settled.core,
      settingsMark: settled.mark,
      ...(only === undefined ? {} : { only: [...only] }),
      ...(only === undefined || given !== undefined ? {} : { lock: lockProblem ?? "fits" }),
    },
  };
}
