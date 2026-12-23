// Finds IDs and names that stand twice (RFC 13 rules 39 to 42, 44 and 45).
import type { JsonPlace } from "@unpublished/contracts";
import { columnNames } from "../names/names.ts";
import { listOf, shownPath, shownValue } from "../shown.ts";
import { type CollectionFile, fixIn } from "./collection-file.ts";
import type { At, Found } from "./found.ts";

/** A collection, a field or a state, and the place where it stands. */
interface Part extends At {
  readonly file: CollectionFile;
  readonly id: string;
  readonly name: string;
}

/** `files` are in the order of their paths, so each list of places is in order too. */
export const findClashes = (files: readonly CollectionFile[]): Found[] => [
  ...sameIds(files),
  ...sameNames(files.map(partOf), "name", (count, name) => `${count} collections have the name ${name}.`),
  ...sameNames(
    files.map((file) => ({ ...partOf(file), name: file.content.plural })),
    "plural",
    (count, plural) => `${count} collections have the plural ${plural}.`,
  ),
  ...files.flatMap((file) => [
    ...sameNames(fieldsIn(file), "name", (count, name) => `${count} fields of this collection have the name ${name}.`),
    ...sameColumns(file),
  ]),
];

const partOf = (file: CollectionFile): Part => ({ file, place: [], id: file.content.id, name: file.content.name });

const fieldsIn = (file: CollectionFile): Part[] =>
  file.content.fields.map(({ id, name }, index) => ({ file, place: ["fields", index], id, name }));

const statesIn = (file: CollectionFile): Part[] =>
  file.content.fields.flatMap((field, index) =>
    field.type === "state"
      ? field.states.map(({ id, name }, at) => ({ file, place: ["fields", index, "states", at], id, name }))
      : [],
  );

/** An entry has no name, so the field that it takes stands for it. */
const takesIn = (file: CollectionFile): Part[] =>
  (file.content.takes ?? []).map(({ id, thing }, index) => ({ file, place: ["takes", index], id, name: thing }));

/** The parts with the same text at `key`, for each text and owner. */
const groupsBy = <P extends Part>(parts: readonly P[], textOf: (part: P) => string): P[][] => [
  ...Map.groupBy(parts, (part) => JSON.stringify([part.file.owner, textOf(part)])).values(),
];

/** The place of `key` in each of them, or undefined if there is only one. */
function placesOf(parts: readonly Part[], key: string): Found["where"] | undefined {
  const [first, ...others] = parts.map(({ file, place }): At => ({ file, place: [...place, key] satisfies JsonPlace }));
  return first === undefined || others.length === 0 ? undefined : [first, ...others];
}

/** In a file and its copies, only the ID of the collection is reported, not what else they share (rule 40). */
function isInCopies(parts: readonly Part[]): boolean {
  const files = new Set(parts.map(({ file }) => file));
  return files.size > 1 && new Set([...files].map(({ content }) => content.id)).size === 1;
}

function sameIds(files: readonly CollectionFile[]): Found[] {
  const inFiles = files.flatMap((file) => [...fieldsIn(file), ...statesIn(file), ...takesIn(file)]);
  return [
    ...groupsBy(files.map(partOf), ({ id }) => id),
    ...groupsBy(inFiles, ({ id }) => id).filter((parts) => !isInCopies(parts)),
  ].flatMap((parts) => {
    const [first, second] = parts;
    const where = placesOf(parts, "id");
    if (first === undefined || where === undefined) {
      return [];
    }
    const names = parts.map(({ name }) => name);
    const isTwice = parts.length === 2;
    if (isTwice && first.place.length === 0 && first.name === second?.name) {
      const files = [first, second].map(({ file }) => shownPath(file.path)).join(" and ");
      const message = `${files} have the same ID, ${first.id}, and the same name, ${shownValue(first.name)}.`;
      const fix = "give the newer one an ID, a name and a plural of its own, and each of its fields a new ID.";
      return [{ code: "schema.duplicate_id", where, message, fix: fixIn(first.file, fix) }];
    }
    const used = isTwice
      ? `twice: ${names.map((name) => `for ${shownValue(name)}`).join(" and ")}`
      : `${parts.length} times: for ${listOf(names)}`;
    const fix = fixIn(first.file, isTwice ? "give the newer one a new ID." : "give the newer ones new IDs.");
    return [{ code: "schema.duplicate_id", where, message: `${first.id} is used ${used}.`, fix }];
  });
}

/** If those with the same name have the same ID too, only the ID is reported. */
const sameNames = (
  parts: readonly Part[],
  key: "name" | "plural",
  messageOf: (count: number, name: string) => string,
): Found[] =>
  groupsBy(parts, ({ name }) => name).flatMap((same) => {
    const where = placesOf(same, key);
    return where === undefined || new Set(same.map(({ id }) => id)).size === 1
      ? []
      : [
          {
            ...{ code: "schema.duplicate_name", where, fix: "rename one of them." },
            message: messageOf(same.length, shownValue(same[0]?.name)),
          },
        ];
  });

/** Two fields that differ in ID and name, but not in the name of a column. The others are reported already. */
function sameColumns(file: CollectionFile): Found[] {
  const columns = file.content.fields.flatMap((field, index) =>
    columnNames(field).map((column) => ({
      ...{ file, place: ["fields", index], id: field.id, name: field.name },
      column,
    })),
  );
  return groupsBy(columns, ({ column }) => column).flatMap((same) => {
    const where = placesOf(same, "name");
    // With more than one of each, some two differ in both.
    const isNew = [same.map(({ id }) => id), same.map(({ name }) => name)].every((all) => new Set(all).size > 1);
    if (where === undefined || !isNew) {
      return [];
    }
    const names = listOf(same.map(({ name }) => name));
    const message = `These fields would be stored under one name, ${shownValue(same[0]?.column)}: ${names}.`;
    return [{ code: "schema.duplicate_name", where, message, fix: "rename one of them." }];
  });
}
