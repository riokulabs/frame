// The model of an app from the files in its folder (RFC 20 rules 4 and 6 to 10).
import { resolve } from "node:path";
import { type ReadApp, readApp } from "@unpublished/kernel";
import { type Model, mergeSchema, readSchema, type SchemaProblem } from "@unpublished/schema";
import type { Prepared } from "./prepared.ts";

export interface AppModel {
  readonly model: Model;
  /** The package of each enabled plugin, by the key of the plugin. */
  readonly packages: Readonly<Record<string, string>>;
  /** They stand here also when nothing is wrong. */
  readonly warnings: readonly SchemaProblem[];
}

/** The step `schema`. `folder` is the full path of the folder of the app. */
export async function modelOf(
  folder: string,
  { plugins }: ReadApp,
): Promise<{ ok: true; value: AppModel } | { ok: false; problems: readonly SchemaProblem[] }> {
  const read = await readSchema(folder);
  if (!read.ok) {
    return read;
  }
  const merged = mergeSchema(read.version, []); // Without the collections of plugins, which nothing reads yet.
  if (!merged.ok) {
    return merged;
  }
  const packages = Object.fromEntries(plugins.map(({ key, name }) => [key, name]));
  return { ok: true, value: { model: merged.model, packages, warnings: merged.warnings } };
}

/** Gives the model of an app alone. It runs no code, reads no setting and no secret, and writes nothing. */
export async function readModel(appFolder: string): Promise<Prepared<AppModel>> {
  const folder = resolve(appFolder); // Once: the current folder may change between the steps.
  const read = await readApp(folder);
  if (!read.ok) {
    return { ok: false, problems: read.problems, notRun: ["schema"] };
  }
  const model = await modelOf(folder, read.app);
  return model.ok ? model : { ok: false, problems: model.problems, notRun: [] };
}
