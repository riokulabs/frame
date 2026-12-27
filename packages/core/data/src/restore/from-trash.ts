// Reads what stands in the trash, and whether it is there for whoever asks.
import { decide, type Principal } from "@unpublished/access";
import type { Json } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import { type Collection, type Field, nameIn, pointsToSeveral } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import {
  type AskingPast,
  hasCondition,
  isReadable,
  loadedWithLinks,
  type NextRecord,
  type PastPlace,
  type Restoring,
} from "../save/save.ts";
import { type KnownFields, knownFields, type ReadValues, valuesIn } from "./other-release.ts";

/** How the rows are written that this release can read. */
const knownForm = 1;
const keptMs = 30 * 24 * 60 * 60 * 1000;

export interface Trashed {
  readonly id: string;
  /** The owner and the ID, with a dot. */
  readonly collection: string;
  readonly deletion: string;
  /** The record that took it along. */
  readonly alongWith: string | null;
  readonly at: string;
  readonly version: number;
  readonly form: number;
  readonly values: Readonly<Record<string, Json>>;
  /** Of a column that only a newer release knew when the record was deleted. */
  readonly columns: Readonly<Record<string, Json>> | null;
}

const shape = {
  record: "id",
  collection: "text",
  deletion: "id",
  along_with: "id",
  at: "datetime",
  version: "integer",
  form: "integer",
  values: "json",
  columns: "json",
} as const;

/** All of one deletion, or one record. */
async function trashed(
  { build, rows, workspaceId }: Session,
  column: "record" | "deletion",
  value: string,
): Promise<readonly Trashed[]> {
  const query = build
    .selectFrom("sys_trash")
    .select(["record", "collection", "deletion", "along_with", "at", "version", "form", "values", "columns"])
    .where("workspace_id", "=", workspaceId)
    .where(column, "=", value)
    .orderBy("record");
  return (await rows(query, shape)).map((row) => ({
    ...{ id: String(row.record), collection: String(row.collection), deletion: String(row.deletion) },
    ...{ alongWith: row.along_with, at: String(row.at), version: Number(row.version), form: Number(row.form) },
    values: Object(row.values),
    columns: row.columns === null ? null : Object(row.columns),
  }));
}

/** This record and each that it took along, directly or through others. */
export async function treeOf(session: Session, root: Trashed): Promise<readonly Trashed[]> {
  const all = await trashed(session, "deletion", root.deletion);
  const under = Map.groupBy(all, ({ alongWith }) => alongWith);
  const tree = [root];
  for (const one of tree) {
    tree.push(...(under.get(one.id) ?? [])); // The loop comes to them later.
  }
  return tree;
}

const keyOf = ({ owner, id }: Pick<Collection, "owner" | "id">) => `${owner}.${id}`;

/** Nothing, if it is written in a way that this release does not know. */
export const readTrashed = (known: KnownFields, row: Trashed): ReadValues =>
  row.form > knownForm ? { ofModel: new Map(), ofHidden: [], isKnown: false } : valuesIn(known, row);

/** Of a field that has no value. One with several links has none of them. */
const noneOf = (field: Field) => (pointsToSeveral(field) ? [] : null);

/** What the model knows of it, with the values as they stood when the record was deleted. */
export function lastRecord(
  { collection }: KnownFields,
  { id, version, values }: Trashed,
  { ofModel }: ReadValues,
): NextRecord {
  const textIn = (name: string) => (typeof values[name] === "string" ? values[name] : null);
  return {
    ...{ collection, id },
    system: {
      ...{ id, version, createdAt: textIn("createdAt"), createdBy: textIn("createdBy") },
      ...{ updatedAt: textIn("updatedAt"), updatedBy: textIn("updatedBy") },
    },
    filled: collection.fields.map((field) => ({
      ...{ name: nameIn(collection, field), field, value: ofModel.get(field) ?? noneOf(field), isGiven: false },
    })),
  };
}

/**
 * The record, if it was deleted in the last 30 days and each of these may read it. Nothing says which of these it was, also
 * not for one that this release cannot read.
 */
export async function shownInTrash(
  place: Pick<Restoring, "model" | "tables" | "access" | "session" | "past">,
  { collection, id, now }: { readonly collection: Collection; readonly id: string; readonly now: string },
  bearers: readonly Principal[],
): Promise<Trashed | undefined> {
  const { session, access } = place;
  const [row] = await trashed(session, "record", id);
  if (row === undefined || row.collection !== keyOf(collection)) {
    return undefined;
  }
  // By the clock of the app, which dated the deletion too. In a test it stands still, far from that of the database.
  if (Date.parse(now) - Date.parse(row.at) > keptMs) {
    return undefined;
  }
  const rule = access.ruleOf(bearers, `${collection.name}.read`);
  if (row.form > knownForm) {
    // Its values cannot be read here, so only a right without a condition counts.
    return rule.never || hasCondition(rule) ? undefined : row;
  }
  const known = knownFields(place, collection);
  return (await isReadable(place, bearers, lastRecord(known, row, readTrashed(known, row)))) ? row : undefined;
}

export interface DeletedPast {
  /** The names of the fields whose past they may not read. */
  readonly restricted: readonly string[];
  /** As they were in the end. Absent: they are gone. */
  readonly last?: NextRecord;
}

/**
 * What these may read of the past of a deleted record. For 30 days, its last values decide. After that nobody can test a
 * condition any more, so only who may read every record of the collection reads on.
 */
export async function pastOfDeleted(
  place: PastPlace,
  { collection, id, now, bearers }: AskingPast,
): Promise<DeletedPast | "only as it is now" | undefined> {
  const { session, access } = place;
  const right = `${collection.name}.read`;
  // Its entries can all be gone, so only the list of all records says for certain what this ID was.
  if (!(await isDeleted(session, collection, id))) {
    return undefined;
  }
  const hiddenBy = (mayRead: (field: Field) => boolean) =>
    collection.fields.filter((field) => !mayRead(field)).map((field) => nameIn(collection, field));
  const [row] = await trashed(session, "record", id);
  if (row === undefined || row.form > knownForm || Date.parse(now) - Date.parse(row.at) > keptMs) {
    return access.wholly(bearers, right)
      ? { restricted: hiddenBy((field) => access.wholly(bearers, right, field)) }
      : undefined;
  }
  const known = knownFields(place, collection);
  const last = lastRecord(known, row, readTrashed(known, row));
  if (!(await isReadable(place, bearers, last))) {
    return undefined;
  }
  const rule = access.pastOf(bearers, collection);
  const record = await loadedWithLinks(place, bearers, last, rule);
  const mayRead = (fields: readonly Field[]) =>
    decide({ rule, reading: "new record", record, after: "no change", fields }).ok;
  return mayRead([]) ? { last, restricted: hiddenBy((field) => mayRead([field])) } : "only as it is now";
}

async function isDeleted({ build, rows, workspaceId }: Session, collection: Collection, id: string): Promise<boolean> {
  const query = build.selectFrom("sys_record").select(["collection", "state"]).where("workspace_id", "=", workspaceId);
  const [entry] = await rows(query.where("id", "=", id), { collection: "text", state: "text" });
  return entry !== undefined && entry.state !== "live" && entry.collection === keyOf(collection);
}

/** Only for whoever may restore it: these answers tell that the record exists. */
export function refuseUnknown({ name }: Collection, { ofModel, isKnown: isWhole }: ReadValues): void {
  if (!isWhole) {
    const message = `This record of ${name} has values that only a newer release knows. A server of that release can restore it.`;
    throw new RaisedDataError("migration.release_too_old", message);
  }
  const isKnown = [...ofModel].every(
    ([field, value]) => field.type !== "state" || field.states.some(({ id }) => id === value),
  );
  if (!isKnown) {
    const message = `This record of ${name} is in a state that only a newer release knows.`;
    throw new RaisedDataError("migration.unknown_state", message);
  }
}

export const collectionIfHere = ({ model }: Pick<Restoring, "model">, row: Trashed): Collection | undefined =>
  model.collections.find((one) => keyOf(one) === row.collection);

/** The collection by its owner and ID. A plugin that was taken out took its collections along. */
export function collectionOf(place: Pick<Restoring, "model">, row: Trashed): Collection {
  const found = collectionIfHere(place, row);
  if (found === undefined) {
    const message =
      "A record that was deleted with this one is of a collection that is not here: it was removed, or its plugin is not enabled.";
    throw new RaisedDataError("migration.release_too_old", message);
  }
  return found;
}
