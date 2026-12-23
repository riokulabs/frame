// Turns the folder of an app into everything that a running app needs (RFC 20). It asks no database.
import { resolve } from "node:path";
import { makeCatalog } from "@unpublished/actions";
import type { Actions, LoadedApp } from "@unpublished/contracts";
import { type Environment, loadApp, readApp } from "@unpublished/kernel";
import type { Prepared } from "./prepared.ts";
import { type AppModel, modelOf } from "./read-model.ts";

export type { AppProblem, Prepared, Step } from "./prepared.ts";
export { type AppModel, readModel } from "./read-model.ts";

export interface PreparedApp extends AppModel {
  readonly app: LoadedApp;
  readonly actions: Actions;
}

/**
 * Gives the app, or every problem of each step that could run. It writes nothing.
 *
 * With a problem, end the process: code that was loaded may still be running.
 */
export async function prepareApp(appFolder: string, environment?: Environment): Promise<Prepared<PreparedApp>> {
  const folder = resolve(appFolder); // Once: the current folder may change between the steps.
  const read = await readApp(folder);
  if (!read.ok) {
    return { ok: false, problems: read.problems, notRun: ["schema", "plugins", "actions"] };
  }
  const model = await modelOf(folder, read.app);
  const loaded = await loadApp(folder, environment, { read: read.app });
  if (!model.ok || !loaded.ok) {
    const problems = [...(model.ok ? [] : model.problems), ...(loaded.ok ? [] : loaded.problems)];
    return { ok: false, problems, notRun: ["actions"] };
  }
  const catalog = makeCatalog(model.value.model, []);
  return catalog.ok
    ? { ok: true, value: { ...model.value, app: loaded.app, actions: catalog.actions } }
    : { ok: false, problems: catalog.problems, notRun: [] };
}
