// Finds what no database could store, and what deserves a warning (RFC 13 rules 51 to 53, 62 and 87).
import type { JsonPlace } from "@unpublished/contracts";
import type { Field } from "../model.ts";
import { columnNames, tableName } from "../names/names.ts";
import { listOf, shownValue } from "../shown.ts";
import { type CollectionFile, fixIn } from "./collection-file.ts";
import type { At, Found } from "./found.ts";

/** Of one collection (rule 51). */
export const mostFields = 250;
export const mostWeight = 65_000;
const mostInIndex = 2600;
const longestName = 63;
const manyStates = 30;

type Weights = Partial<Record<Field["type"], number>>;
const inCollection: Weights = { string: 2050, enum: 258, state: 258, zonedDatetime: 300 };
const inIndex: Weights = { string: 2052, enum: 260, state: 260 };
/** Of any other type, and in an index also of the fields that every record has. */
const otherWeight = 24;

type Weighed = Parameters<typeof columnNames>[0];

/** What has no column weighs nothing. */
const weightOf = (fields: readonly (Weighed | undefined)[], weights: Weights) =>
  fields
    .filter((field) => field === undefined || columnNames(field).length > 0)
    .reduce((sum, field) => sum + ((field && weights[field.type]) ?? otherWeight), 0);

/** What fields weigh together in one collection (rule 51). */
export const fieldsWeight = (fields: readonly Weighed[]): number => weightOf(fields, inCollection);

export const findSizes = (files: readonly CollectionFile[]): Found[] =>
  files.flatMap((file) => [...tooManyFields(file), ...tooLargeIndexes(file), ...tooLongNames(file)]);

function tooManyFields(file: CollectionFile): Found[] {
  const { name, fields } = file.content;
  const weight = fieldsWeight(fields);
  if (fields.length <= mostFields && weight <= mostWeight) {
    return [];
  }
  const has = `${shownValue(name)} has ${fields.length} fields, which weigh ${weight}`;
  const message = `${has}. It can have at most ${mostFields}, and they can weigh at most ${mostWeight}.`;
  const fix = 'use "text" for long texts, or move some fields to a second collection.';
  return [{ code: "schema.collection_too_large", where: [{ file, place: [] }], message, fix }];
}

function tooLargeIndexes(file: CollectionFile): Found[] {
  const { fields, indexes = [] } = file.content;
  const byName = new Map(fields.map((field) => [field.name, field]));
  return indexes.flatMap((index, at) => {
    const weight = weightOf(
      index.map((name) => byName.get(name)),
      inIndex,
    );
    const message = `The index over ${listOf(index)} weighs ${weight}. It can weigh at most ${mostInIndex}.`;
    const where: Found["where"] = [{ file, place: ["indexes", at] }];
    return weight <= mostInIndex
      ? []
      : [{ code: "schema.index_too_large", where, message, fix: 'take a "string" or an "enum" out of it.' }];
  });
}

function tooLongNames(file: CollectionFile): Found[] {
  const { content } = file;
  const check = (what: string, names: readonly string[], place: JsonPlace): Found[] => {
    const longest = names.reduce((a, b) => (b.length > a.length ? b : a), "");
    const message =
      `${what} would be stored as ${shownValue(longest)}, which has ${longest.length} characters. ` +
      `At most ${longestName} are possible.`;
    return longest.length <= longestName
      ? []
      : [{ code: "schema.name_too_long", where: [{ file, place }], message, fix: "choose a shorter name." }];
  };
  return [
    ...check("This collection", [tableName(content)], ["name"]),
    ...content.fields.flatMap((field, index) => check("This field", columnNames(field), ["fields", index, "name"])),
  ];
}

export const findWarnings = (files: readonly CollectionFile[]): Found[] =>
  files.flatMap((file) => [...withManyStates(file), ...withoutPersonal(file)]);

const withManyStates = (file: CollectionFile): Found[] =>
  file.content.fields.flatMap((field, index) => {
    if (field.type !== "state" || field.states.length <= manyStates) {
      return [];
    }
    const message = `This field has ${field.states.length} states. More than ${manyStates} are hard to keep apart.`;
    const where: Found["where"] = [{ file, place: ["fields", index, "states"] }];
    return [{ code: "schema.many_states", where, message, fix: "make some of them a field of their own." }];
  });

/** One warning for the whole file. None for a state or a number that counts up: they say nothing about a person. */
function withoutPersonal(file: CollectionFile): Found[] {
  const open = file.content.fields.flatMap(({ name, type, personal }, index) =>
    personal === undefined && type !== "state" && type !== "number"
      ? [{ name, at: { file, place: ["fields", index] } satisfies At }]
      : [],
  );
  const [first, ...others] = open.map(({ at }) => at);
  if (first === undefined) {
    return [];
  }
  const names = listOf(open.map(({ name }) => name));
  const isOne = others.length === 0;
  const message = isOne
    ? `${names} does not say whether it holds data about a person. Until it does, it is treated as if it did.`
    : `${names} do not say whether they hold data about a person. Until they do, they are treated as if they did.`;
  const fix = fixIn(file, `write "personal": true or "personal": false${isOne ? "" : " for each"}.`);
  return [{ code: "schema.personal_not_set", where: [first, ...others], message, fix }];
}
