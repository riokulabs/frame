// Finds what no database could store, and what deserves a warning (RFC 13 rules 51 to 53, 62 and 87).
import type { JsonPlace } from "@unpublished/contracts";
import type { Field } from "../model.ts";
import { columnNames, roomFor, tableName } from "../names/names.ts";
import { listOf, shownValue } from "../shown.ts";
import { addedAsWritten, placesOfAdding, shownAdding } from "./added.ts";
import { type CollectionFile, type FieldContent, fixIn, type Source } from "./collection-file.ts";
import type { At, Found } from "./found.ts";

/** Of one collection (rule 51). */
export const mostFields = 250;
export const mostWeight = 65_000;
export const mostInIndex = 2600;
const longestName = 63;
const manyStates = 30;

type Weights = Partial<Record<Field["type"], number>>;
const inCollection: Weights = { enum: 258, state: 258, zonedDatetime: 300 };
const inIndex: Weights = { enum: 260, state: 260 };
/** Of any other type, and in an index also of the fields that every record has. */
const otherWeight = 24;

type Weighed = Parameters<typeof columnNames>[0] & { readonly max?: unknown };

/** Each character of a text counts four bytes. `more`: what the text needs besides. */
const weightOfOne = (field: Weighed | undefined, weights: Weights, more: number): number =>
  field?.type === "string"
    ? 4 * roomFor(typeof field.max === "number" ? field.max : undefined) + more
    : ((field && weights[field.type]) ?? otherWeight);

/** What has no column weighs nothing. */
const weightOf = (fields: readonly (Weighed | undefined)[], weights: Weights, more: number) =>
  fields
    .filter((field) => field === undefined || columnNames(field).length > 0)
    .reduce((sum, field) => sum + weightOfOne(field, weights, more), 0);

/** What fields weigh together in one collection (rule 51). */
export const fieldsWeight = (fields: readonly Weighed[]): number => weightOf(fields, inCollection, 2);

/** What the entries of an index weigh together (rule 52). Nothing stands for a field that every record has. */
export const indexWeight = (fields: readonly (Weighed | undefined)[]): number => weightOf(fields, inIndex, 4);

export const findSizes = (files: readonly CollectionFile[]): Found[] =>
  files.flatMap((file) => [...tooManyFields(file), ...tooLargeIndexes(file), ...tooLongNames(file)]);

function tooManyFields(file: CollectionFile): Found[] {
  const { name } = file.content;
  const added = file.added?.fields ?? [];
  const fields = [...file.content.fields, ...added.map(({ content }) => content)];
  const weight = fieldsWeight(fields);
  if (fields.length <= mostFields && weight <= mostWeight) {
    return [];
  }
  const has = `${shownValue(name)} has ${fields.length} fields, which weigh ${weight}`;
  const message = `${has}. It can have at most ${mostFields}, and they can weigh at most ${mostWeight}.`;
  const also = added.length === 0 ? "" : ` Of these, ${shownAdding(file)}.`;
  const second = "move some fields to a second collection";
  const fix =
    weight <= mostWeight ? `${second}.` : `give strings a smaller "max", use "text" for long ones, or ${second}.`;
  const where: Found["where"] = [{ file, place: [] }, ...placesOfAdding(file)];
  return [{ code: "schema.collection_too_large", where, message: message + also, fix }];
}

function tooLargeIndexes(file: CollectionFile): Found[] {
  const { fields, indexes = [] } = file.content;
  const added = file.added ?? { fields: [], indexes: [] };
  const byName = new Map([
    ...fields.map((field) => [field.name, field] as const),
    ...added.fields.map(({ name, content }) => [name, content] as const),
  ]);
  const own = indexes.map((names, at) => ({ names, written: names, file, place: ["indexes", at] }));
  return [...own, ...added.indexes].flatMap(({ names, written, ...at }) => {
    const weight = indexWeight(names.map((name) => byName.get(name)));
    const message = `The index over ${listOf(written)} weighs ${weight}. It can weigh at most ${mostInIndex}.`;
    const where: Found["where"] = [{ file: at.file, place: at.place }];
    return weight <= mostInIndex
      ? []
      : [
          {
            code: "schema.index_too_large",
            where,
            message,
            fix: 'give its strings a smaller "max", or take one out of it.',
          },
        ];
  });
}

function tooLongNames(file: CollectionFile): Found[] {
  const { content } = file;
  const check = (what: string, names: readonly string[], place: JsonPlace, from: Source = file): Found[] => {
    const longest = names.reduce((a, b) => (b.length > a.length ? b : a), "");
    const message =
      `${what} would be stored as ${shownValue(longest)}, which has ${longest.length} characters. ` +
      `At most ${longestName} are possible.`;
    return longest.length <= longestName
      ? []
      : [{ code: "schema.name_too_long", where: [{ file: from, place }], message, fix: "choose a shorter name." }];
  };
  return [
    ...check("This collection", [tableName(content)], ["name"]),
    ...content.fields.flatMap((field, index) => check("This field", columnNames(field), ["fields", index, "name"])),
    ...(file.added?.fields ?? []).flatMap((one) =>
      check("This field", columnNames({ ...one.content, name: one.name }), [...one.place, "name"], one.file),
    ),
  ];
}

export const findWarnings = (files: readonly CollectionFile[]): Found[] =>
  files.flatMap((file) => [
    ...withManyStates(file),
    ...withoutPersonal(
      file,
      file.content.fields.map((field, index) => ({ field, at: { file, place: ["fields", index] } })),
    ),
    ...[...Map.groupBy(addedAsWritten(file), (one) => one.file)].flatMap(([from, fields]) =>
      withoutPersonal(
        from,
        fields.map(({ content, place }) => ({ field: content, at: { file: from, place } })),
      ),
    ),
  ]);

const withManyStates = (file: CollectionFile): Found[] =>
  file.content.fields.flatMap((field, index) => {
    if (field.type !== "state" || field.states.length <= manyStates) {
      return [];
    }
    const message = `This field has ${field.states.length} states. More than ${manyStates} are hard to keep apart.`;
    const where: Found["where"] = [{ file, place: ["fields", index, "states"] }];
    return [{ code: "schema.many_states", where, message, fix: "make some of them a field of their own." }];
  });

interface Placed {
  readonly field: FieldContent;
  readonly at: At;
}

/** One warning for the whole file. None for a state or a number that counts up: they say nothing about a person. */
function withoutPersonal(file: Source, fields: readonly Placed[]): Found[] {
  const open = fields.flatMap(({ field: { name, type, personal }, at }) =>
    personal === undefined && type !== "state" && type !== "number" ? [{ name, at }] : [],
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
