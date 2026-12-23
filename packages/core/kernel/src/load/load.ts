// Loads an app: its configuration, the resolution, and the keys, settings and code of its plugins (RFC 9 and 10).
import { resolve as absolutePath } from "node:path";
import type {
  AppConfig,
  LoadedApp,
  LoadProblem,
  PluginManifest,
  Resolution,
  ResolveProblem,
} from "@unpublished/contracts";
import { connect } from "../connect.ts";
import { resolve, startOrder } from "../resolve/resolve.ts";
import { type Environment, readSettings } from "../settings/settings.ts";
import { checkKeys } from "./check-keys.ts";
import { loadPlugins } from "./load-plugins.ts";
import { readConfig } from "./read-config.ts";
import { readManifests } from "./read-manifests.ts";

interface Failed {
  ok: false;
  problems: (LoadProblem | ResolveProblem)[];
}
interface CheckedApp {
  ok: true;
  config: AppConfig;
  resolution: Resolution;
  /** Sorted by the name of the package. */
  plugins: { name: string; folder: string; manifest: PluginManifest & Record<string, unknown> }[];
}

/** The steps before any code of a plugin runs. Loading and locking an app both begin with them. */
export async function checkApp(appFolder: string): Promise<CheckedApp | Failed> {
  const folder = absolutePath(appFolder); // Once: the current folder may change between the steps.
  const read = await readConfig(folder);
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
  return problems.length > 0 ? { ok: false, problems } : { ok: true, config, resolution: resolved.resolution, plugins };
}

/**
 * Gives the whole app, or every problem of the first step that has one. No code of a plugin runs before the last step.
 *
 * With a problem, end the process: code that was loaded may still be running. No text of a problem may go into a reply
 * to a request. Never hand the app to a plugin: it gives the settings and secrets of every plugin.
 */
export async function loadApp(
  appFolder: string,
  environment: Environment = process.env,
): Promise<{ ok: true; app: LoadedApp } | Failed> {
  const checked = await checkApp(appFolder);
  if (!checked.ok) {
    return checked;
  }
  const { config, resolution, plugins } = checked;
  const settled = await readSettings(
    config,
    new Map(plugins.map(({ name, manifest }) => [name, manifest])),
    environment,
  );
  if (!settled.ok) {
    return settled;
  }
  const loaded = await loadPlugins(plugins);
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
      settingsMark: settled.mark,
    },
  };
}
