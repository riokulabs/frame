// Turns the folder of an app into everything that a running app needs (RFC 20). It asks no database.
import { resolve } from "node:path";
import type { LoadedApp } from "@unpublished/contracts";
import { type Environment, loadApp, readApp } from "@unpublished/kernel";
import { type Catalog, catalogOf } from "./catalog.ts";
import { readOwnCode } from "./own-code.ts";
import type { AppProblem, Prepared } from "./prepared.ts";
import { type AppModel, modelOf } from "./read-model.ts";

export type { AppProblem, Prepared, Step } from "./prepared.ts";
export { type AppModel, readModel } from "./read-model.ts";

export interface PreparedApp extends AppModel, Catalog {
  readonly app: LoadedApp;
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
    return { ok: false, problems: read.problems, notRun: ["schema", "plugins", "code", "actions"] };
  }
  const model = await modelOf(folder, read.app);
  const loaded = await loadApp(folder, environment, { read: read.app });
  const own = await readOwnCode(folder);
  if (!model.ok || !loaded.ok || !own.ok) {
    const problems = [model, loaded, own].flatMap((step): readonly AppProblem[] => (step.ok ? [] : step.problems));
    return { ok: false, problems, notRun: ["actions"] };
  }
  const catalog = catalogOf(model.value.model, own.code, read.app, loaded.app);
  return catalog.ok
    ? { ok: true, value: { ...model.value, ...catalog.value, app: loaded.app } }
    : { ok: false, problems: catalog.problems, notRun: [] };
}
