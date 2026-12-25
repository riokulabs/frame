// Apps to start and stop in a test, and what is reported about them.
import type { LoadedApp, PluginCode, RunProblem } from "@unpublished/contracts";
import { connect } from "@unpublished/kernel";
import { noSettings } from "../../src/settings/settings.ts";

/** Plugins in the order of their start. `mail`, if it has services, provides what the others need. */
export function appOf(plugins: Record<string, Partial<PluginCode>>, more: Partial<LoadedApp> = {}): LoadedApp {
  const names = Object.keys(plugins);
  const code = new Map(names.map((name) => [name, { key: name, ...plugins[name] }]));
  const capabilities = plugins.mail?.services ? [{ name: "run.notify", provider: "mail", version: "1.0.0" }] : [];
  const needs = names.map((plugin) => ({ capability: "run.notify", plugin, range: "^1.0" }));
  const resolution = { capabilities, needs };
  return {
    config: { app: "helpdesk", plugins: names },
    resolution,
    plugins: [...code].map(([name, own]) => ({ name, key: name, folder: `/app/${name}`, code: own, entries: [] })),
    contextOf: connect(resolution, code, new Map()),
    core: noSettings("core"),
    mode: { mode: "development" },
    settingsMark: "",
    folder: "/app",
    holdsSecret: () => false,
    ...more,
  };
}
/** What stands in place of the text and the place of an error once the app has run. */
export const textLeftOut = "The text of the error is left out, because the app was running.";
export const placeUnknown = "The place is not known.";

/** Without the places, which are tested with the texts of errors. */
export const withoutPlaces = (problems: RunProblem[]) =>
  problems.map((problem) => ({ ...problem, where: problem.where.map((place) => place.split(":")[0]) }));

export const notStarted = (reason: string, fix: string): RunProblem => ({
  code: "plugin.start_failed",
  plugin: "survey",
  message: `survey could not start.\n${reason}`,
  where: ["survey"],
  fix,
});
export const notStopped = (plugin: string, reason: string, fix: string): RunProblem => ({
  code: "plugin.stop_failed",
  plugin,
  message: `${plugin} could not stop.\n${reason}`,
  where: [plugin],
  fix,
});
