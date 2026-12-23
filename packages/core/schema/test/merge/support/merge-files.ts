// Merges files that a test gives as objects, without a folder.
import assert from "node:assert/strict";
import { type Json, readJson } from "@unpublished/contracts";
import { type MergeOutcome, type Model, mergeSchema } from "@unpublished/schema";
import { checkCollection, FileCheck } from "../../../src/check/check.ts";
import { versionOf } from "../../../src/version.ts";

export type Files = Readonly<Record<string, object>>;

/** The files stand in the version as they are given here. Each has to be right by itself. */
export function merge(files: Files): MergeOutcome {
  const contents = Object.entries(files).map(([file, value]) => {
    const json = readJson(Buffer.from(JSON.stringify(value)), 20);
    assert(json.ok, file);
    const content = json.value as Record<string, Json>;
    const check = new FileCheck(file, { value: content, places: json.places, repeated: json.repeated });
    checkCollection(check, content);
    assert.deepEqual(check.finish(), [], file);
    return { file, content };
  });
  return mergeSchema(versionOf(contents));
}

export function modelOf(files: Files): Model {
  const outcome = merge(files);
  assert(outcome.ok, JSON.stringify(outcome));
  return outcome.model;
}

/** Each problem as its code, its file and its place. */
export function problemsOf(files: Files): (string | undefined)[][] {
  const outcome = merge(files);
  return outcome.ok
    ? []
    : outcome.problems.map(({ code, where }) => [code, ...where.flatMap((at) => [at.file, at.place])]);
}

/** A collection of the workspace with these fields. Its ID and plural follow from its name. */
export const collection = (name: string, fields: object[], rest: object = {}) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace", fields },
  ...rest,
});
