// Finds IDs and names that stand twice (RFC 13 rules 39 to 42, 44 and 45).
import type { JsonPlace } from "@unpublished/contracts";
import { columnNames } from "../names/names.ts";
import { listOf, shownPath, shownValue } from "../shown.ts";
import { addedAsWritten } from "./added.ts";
import { type CollectionFile, type FieldContent, fixIn, type Source } from "./collection-file.ts";
import { type At, compareFiles, type Found } from "./found.ts";

/** A collection, a field or a state, and the place where it stands. */
interface Part extends At {
  readonly owner: string;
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
    ...sameNames(
      [...fieldsIn(file), ...addedIn(file)],
      "name",
      (count, name) => `${count} fields of this collection have the name ${name}.`,
    ),
    ...sameColumns(file),
  ]),
];

const partOf = (file: CollectionFile): Part => ({
  ...{ owner: file.owner, file, place: [], id: file.content.id, name: file.content.name },
});

/** `stored` is the field with its name in the model. */
interface FieldPart extends Part {
  readonly stored: FieldContent;
}

const fieldsIn = (file: CollectionFile): FieldPart[] =>
  file.content.fields.map((stored, index) => ({
    ...{ owner: file.owner, file, place: ["fields", index], id: stored.id, name: stored.name, stored },
  }));

/** With the names from the files of the plugins. */
const addedIn = (file: CollectionFile): FieldPart[] =>
  addedAsWritten(file).map(({ owner, file: from, place, name, content }) => ({
    ...{ owner, file: from, place, id: content.id, name: content.name, stored: { ...content, name } },
  }));

const statesIn = (file: CollectionFile): Part[] =>
  file.content.fields.flatMap((field, index) =>
    field.type === "state"
      ? field.states.map(({ id, name }, at) => ({
          ...{ owner: file.owner, file, place: ["fields", index, "states", at], id, name },
        }))
      : [],
  );

/** An entry has no name, so the field that it takes stands for it. */
const takesIn = (file: CollectionFile): Part[] =>
  (file.content.takes ?? []).map(({ id, thing }, index) => ({
    ...{ owner: file.owner, file, place: ["takes", index], id, name: thing },
  }));

/** The parts with the same text at `key`, for each text and owner. */
const groupsBy = <P extends Part>(parts: readonly P[], textOf: (part: P) => string): P[][] => [
  ...Map.groupBy(parts, (part) => JSON.stringify([part.owner, textOf(part)])).values(),
];

/** The place of `key` in each of them, or undefined if there is only one. */
function placesOf(parts: readonly Part[], key: string): Found["where"] | undefined {
  const [first, ...others] = parts.map(({ file, place }): At => ({ file, place: [...place, key] satisfies JsonPlace }));
  return first === undefined || others.length === 0 ? undefined : [first, ...others];
}

/** The ID of the collection. A file that only adds fields has none, and its copy adds to the same collection. */
const whatItIs = ({ content }: Source) => ("extends" in content ? content.extends : "id" in content && content.id);

/** In a file and its copies, only the ID of the collection is reported, not what else they share (rule 40). */
function isInCopies(parts: readonly Part[]): boolean {
  const files = new Set(parts.map(({ file }) => file));
  return files.size > 1 && new Set([...files].map(whatItIs)).size === 1;
}

function sameIds(files: readonly CollectionFile[]): Found[] {
  const inFiles = files
    .flatMap((file) => [...fieldsIn(file), ...addedIn(file), ...statesIn(file), ...takesIn(file)])
    // What a plugin adds stands with the collection that takes it.
    .sort((a, b) => compareFiles(a.file, b.file));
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
  const columns = [...fieldsIn(file), ...addedIn(file)].flatMap((part) =>
    columnNames(part.stored).map((column) => ({ ...part, column })),
  );
  return [...Map.groupBy(columns, ({ column }) => column).values()].flatMap((some) => {
    const same = some.toSorted((a, b) => compareFiles(a.file, b.file));
    const where = placesOf(same, "name");
    // With more than one of each, some two differ in both.
    const isNew = [same.map(({ owner, id }) => `${owner} ${id}`), same.map(({ stored }) => stored.name)].every(
      (all) => new Set(all).size > 1,
    );
    if (where === undefined || !isNew) {
      return [];
    }
    const names = listOf(same.map(({ name }) => name));
    const message = `These fields would be stored under one name, ${shownValue(same[0]?.column)}: ${names}.`;
    return [{ code: "schema.duplicate_name", where, message, fix: "rename one of them." }];
  });
}
