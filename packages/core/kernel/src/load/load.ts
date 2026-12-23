// Loads an app: its configuration, the resolution, the keys of its plugins and their code (RFC 9).
import { resolve as absolutePath } from "node:path";
import type { LoadedApp, LoadProblem, PluginManifest, ResolveProblem } from "@unpublished/contracts";
import { connect } from "../connect.ts";
import { resolve, startOrder } from "../resolve/resolve.ts";
import { checkKeys } from "./check-keys.ts";
import { loadPlugins } from "./load-plugins.ts";
import { readConfig } from "./read-config.ts";
import { readManifests } from "./read-manifests.ts";

/**
 * Gives the whole app, or every problem of the first step that has one. No code of a plugin runs before the last step.
 *
 * With a problem, end the process: code that was loaded may still be running. No text of a problem may go into a reply
 * to a request.
 */
export async function loadApp(
  appFolder: string,
): Promise<{ ok: true; app: LoadedApp } | { ok: false; problems: (LoadProblem | ResolveProblem)[] }> {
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
  const { resolution } = resolved;
  const plugins = [...manifests]
    .flatMap(([name, found]) =>
      found.ok
        ? [{ name, folder: found.folder, manifest: found.content as PluginManifest & Record<string, unknown> }]
        : [],
    )
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const problems = checkKeys(plugins);
  if (problems.length > 0) {
    return { ok: false, problems };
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
        .map(({ name, folder, manifest }) => ({ name, key: manifest.key, folder }))
        .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)),
      contextOf: connect(resolution, loaded.code),
    },
  };
}
