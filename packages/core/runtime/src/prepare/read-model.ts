// The model of an app from the files in its folder (RFC 20 rules 4 and 6 to 10).
import { resolve } from "node:path";
import { allowedFor } from "@unpublished/actions";
import type { LoadProblem, PluginManifest } from "@unpublished/contracts";
import { type ReadApp, readApp } from "@unpublished/kernel";
import { type Model, mergeSchema, type PluginSchema, readSchema, type SchemaProblem } from "@unpublished/schema";
import { takesNotYet } from "./not-yet.ts";
import type { AppProblem, Prepared } from "./prepared.ts";
import { similarFolders } from "./similar-folders.ts";

export interface AppModel {
  readonly model: Model;
  /** The package of each enabled plugin, by the key of the plugin. */
  readonly packages: Readonly<Record<string, string>>;
  /** The schema file of each collection of the app itself, by the name of the collection. */
  readonly schemaFiles: ReadonlyMap<string, string>;
  /** Those of merging, then one for each folder that nobody reads. They stand here also when nothing is wrong. */
  readonly warnings: readonly (SchemaProblem | LoadProblem)[];
}

type Refused = { readonly ok: false; readonly problems: readonly AppProblem[] };

/** The step `app`. `folder` is the full path of the folder of the app. */
export async function configOf(
  folder: string,
): Promise<{ ok: true; app: ReadApp; warnings: readonly LoadProblem[] } | Refused> {
  return withFolders(folder, await readApp(folder));
}

/** What was read, unless a folder of the app has a name that some computers do not find. */
export async function withFolders<App>(
  folder: string,
  read: { ok: true; app: App } | Refused,
): Promise<{ ok: true; app: App; warnings: readonly LoadProblem[] } | Refused> {
  const { problems, warnings } = await similarFolders(folder);
  if (!read.ok || problems.length > 0) {
    return { ok: false, problems: [...(read.ok ? [] : read.problems), ...problems] };
  }
  return { ok: true, app: read.app, warnings };
}

/** What a refused app says about them. Without any, nothing. */
export const similarOf = ({ warnings }: { readonly warnings: readonly LoadProblem[] }) =>
  warnings.length === 0 ? {} : { warnings };

type ReadModel =
  | { readonly ok: true; readonly value: AppModel }
  /** With `despite`, nothing is wrong with the model itself. So the other steps can look for more problems. */
  | { readonly ok: false; readonly problems: readonly SchemaProblem[]; readonly despite?: AppModel };

/** The step `schema`. `similar` are the warnings of the step `app`, which stand behind those of merging. */
export async function modelOf(
  folder: string,
  { plugins, config }: ReadApp,
  similar: readonly LoadProblem[],
): Promise<ReadModel> {
  const own = await readSchema(folder);
  const read: PluginSchema[] = [];
  for (const { name, key, folder: ofPlugin, manifest } of plugins) {
    // Both names belong to RFC 13 and 49, so the type of a manifest does not know them. Merging checks their form.
    const { schema, extends: added } = manifest as PluginManifest & { schema?: unknown; extends?: unknown };
    const mayHold = allowedFor(config.mayHold, name);
    read.push({ name, key, schema, extends: added, mayHold, read: await readSchema(ofPlugin) });
  }
  if (!own.ok) {
    return { ok: false, problems: [...own.problems, ...problemsOf(read)] };
  }
  const merged = mergeSchema(own.version, read);
  if (!merged.ok) {
    return merged;
  }
  const packages = Object.fromEntries(plugins.map(({ key, name }) => [key, name]));
  const warnings = [...merged.warnings, ...similar];
  const schemaFiles = new Map(
    own.version.files.flatMap(({ file, content }) => {
      const name = typeof content === "object" && content !== null && "name" in content ? content["name"] : undefined;
      return typeof name === "string" ? [[name, file] as const] : [];
    }),
  );
  const value = { model: merged.model, packages, schemaFiles, warnings };
  const problems = takesNotYet(merged.model, own.version, read);
  return problems.length > 0 ? { ok: false, problems, despite: value } : { ok: true, value };
}

/** What is wrong in the files of the plugins, each with its plugin. Nothing is merged: only those with a problem count. */
function problemsOf(plugins: readonly PluginSchema[]): readonly SchemaProblem[] {
  const wrong = plugins.filter(({ read }) => !read.ok);
  const outcome = mergeSchema({ hash: "", files: [] }, wrong);
  return outcome.ok ? [] : outcome.problems;
}

/** Gives the model of an app alone. It runs no code, reads no setting and no secret, and writes nothing. */
export async function readModel(appFolder: string): Promise<Prepared<AppModel>> {
  const folder = resolve(appFolder); // Once: the current folder may change between the steps.
  const read = await configOf(folder);
  if (!read.ok) {
    return { ok: false, problems: read.problems, notRun: ["schema"] };
  }
  const model = await modelOf(folder, read.app, read.warnings);
  return model.ok ? model : { ok: false, problems: model.problems, notRun: [], ...similarOf(read) };
}
