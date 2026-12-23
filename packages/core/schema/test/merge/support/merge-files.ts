// Merges files that a test gives as objects, without a folder.
import assert from "node:assert/strict";
import { type Json, readJson } from "@unpublished/contracts";
import { type MergeOutcome, type Model, mergeSchema, type PluginSchema, type SchemaVersion } from "@unpublished/schema";
import { checkSchemaFile, FileCheck } from "../../../src/check/check.ts";
import { versionOf } from "../../../src/version.ts";

export type Files = Readonly<Record<string, object>>;

/** The files stand in the version as they are given here. Each has to be right by itself. */
function versionWith(files: Files): SchemaVersion {
  const contents = Object.entries(files).map(([file, value]) => {
    const json = readJson(Buffer.from(JSON.stringify(value)), 20);
    assert(json.ok, file);
    const content = json.value as Record<string, Json>;
    const check = new FileCheck(file, { value: content, places: json.places, repeated: json.repeated });
    checkSchemaFile(check, content);
    assert.deepEqual(check.finish(), [], file);
    return { file, content };
  });
  return versionOf(contents);
}

export const merge = (files: Files, plugins: readonly PluginSchema[] = []): MergeOutcome =>
  mergeSchema(versionWith(files), plugins);

/** A plugin with these files. Its manifest lists what they describe. */
export const pluginWith = (key: string, files: Files, rest: Partial<PluginSchema> = {}): PluginSchema => ({
  name: `@kite/${key}`,
  key,
  read: { ok: true, version: versionWith(files) },
  schema: Object.values(files).flatMap((content) => ("name" in content ? [content.name] : [])),
  extends: Object.fromEntries(
    Object.values(files).flatMap((content) => {
      const { extends: target, fields } = content as { extends?: string; fields: { name: string }[] };
      return target === undefined ? [] : [[target, fields.map(({ name }) => name)]];
    }),
  ),
  ...rest,
});

/** A file that adds these fields to the collection `target`. */
export const addition = (target: string, fields: object[], rest: object = {}) => ({
  ...{ format: 1, extends: target, fields },
  ...rest,
});

export function modelOf(files: Files, plugins?: readonly PluginSchema[]): Model {
  const outcome = merge(files, plugins);
  assert(outcome.ok, JSON.stringify(outcome));
  return outcome.model;
}

/** Each problem as its code and its places: the plugin if there is one, the file and the place in it. */
export function problemsOf(files: Files, plugins?: readonly PluginSchema[]): (string | undefined)[][] {
  const outcome = merge(files, plugins);
  return outcome.ok
    ? []
    : outcome.problems.map(({ code, where }) => [
        code,
        ...where.flatMap(({ plugin, file, place }) => [...(plugin === undefined ? [] : [plugin]), file, place]),
      ]);
}

/** These entries in every order. */
export const orders = <T>(entries: readonly T[]): T[][] =>
  entries.length < 2
    ? [[...entries]]
    : entries.flatMap((entry, index) => orders(entries.toSpliced(index, 1)).map((others) => [entry, ...others]));

/** A collection of the workspace with these fields. Its ID and plural follow from its name. */
export const collection = (name: string, fields: object[], rest: object = {}) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace", fields },
  ...rest,
});

/** A collection whose name may have a dot, so its ID and plural do not follow from it. */
export const named = (name: string, fields: object[] = [], rest: object = {}) =>
  collection(name, fields, { id: "col_survey", plural: "surveys", ...rest });
