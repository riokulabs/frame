// Reads records for the code of a migration, and saves what it worked out: beside people who save the same records, and never over
// what one of them entered.
import { createHash, randomBytes } from "node:crypto";
import type { Json } from "@unpublished/contracts";
import {
  byCodeColumn,
  type CodeRecord,
  type CodeTask,
  type Database,
  fromOther,
  newIdAt,
  type RecordWork,
  type Session,
  stored,
  type Table,
} from "@unpublished/database";
import { type Collection, checkValue, type Field, plainForm, pointsToSeveral, type Ref } from "@unpublished/schema";
import { columnsOf as columnsFor, valueFrom } from "../find/find.ts";
import { type RecordChange, writeHistory } from "../history/history.ts";
import { columnsOf } from "./columns.ts";
import { asSaved } from "./content.ts";
import { valuesOf } from "./current.ts";
import { changeFoldsOfEach } from "./folds.ts";
import { tableIn } from "./places.ts";
import { countOfLinks, linksOfAll } from "./several-links.ts";
import { updateEach } from "./update-each.ts";

export interface CodePlace {
  readonly database: Database;
  /** Of the migration before, with the fields that the code reads. */
  readonly before: readonly Table[];
  readonly tables: readonly Table[];
}
type Reading = Awaited<ReturnType<RecordWork["readForCode"]>>;
type Saved = Awaited<ReturnType<RecordWork["saveWorkedOut"]>>;

const action = "core.migration.code";
/** The limits of a request do not hold for a run. */
const statementMs = 60_000;
/** What the code gets at once, and so what stands in memory. A larger record comes alone. */
const mostBytes = 8_000_000;

const keyOf = ({ owner, id }: Ref) => `${owner}.${id}`;

interface Fields {
  readonly collection: Collection;
  readonly table: Table;
  /** As it was before the migration. */
  readonly old: Collection;
  readonly oldTable: Table;
  readonly before: readonly Table[];
  readonly from: readonly Field[];
  readonly to: readonly Field[];
}
function fieldsOf(place: CodePlace, task: CodeTask): Fields {
  const collectionIn = ({ collections }: CodeTask["model"]) => {
    const found = collections.find((one) => keyOf(one) === keyOf(task.collection));
    if (found === undefined) {
      throw new TypeError("The code and the model are not of the same migration.");
    }
    return found;
  };
  const [old, collection] = [collectionIn(task.before), collectionIn(task.model)];
  const those = ({ fields }: Collection, refs: readonly Ref[]) =>
    refs.flatMap((ref) => fields.find((field) => keyOf(field) === keyOf(ref)) ?? []);
  return {
    ...{ collection, table: tableIn(place.tables, collection) },
    ...{ old, oldTable: tableIn(place.before, old), before: place.before },
    ...{ from: those(old, task.from), to: those(collection, task.to) },
  };
}

type Digests = Readonly<Record<string, string>>;
/** A record as it stands there now. */
interface Now {
  readonly id: string;
  readonly from: ReadonlyMap<Field, Json>;
  readonly to: ReadonlyMap<Field, Json>;
  readonly digests: Digests;
  /** Of one in the trash: its row. */
  readonly row?: { readonly values: Record<string, Json>; readonly columns: Record<string, Json> };
  readonly version: number;
}

const digestWith = (salt: string, value: Json) =>
  `${salt}:${createHash("sha256").update(salt).update(plainForm(value)).digest("base64url")}`;
/** With a salt of its own, so nobody can compare two records, or guess a short value from a list. */
const digestOf = (value: Json) => digestWith(randomBytes(12).toString("base64url"), value);
const isDigestOf = (digest: string, value: Json) => digestWith(digest.split(":", 1)[0] ?? "", value) === digest;

/** What a person entered stays: it is there, and is not what the run has saved last. */
function isOpen({ to, digests }: Now, field: Field): boolean {
  const value = to.get(field) ?? null;
  const digest = digests[keyOf(field)];
  return digest === undefined ? value === null : isDigestOf(digest, value);
}

function seenIn({ from, to, digests }: Now): string {
  const all = [[...from.values()], [...to.values()], digests] as unknown as Json;
  return createHash("sha256").update(plainForm(all)).digest("base64url");
}

export async function readForCode(place: CodePlace, task: CodeTask, ids: readonly string[]): Promise<Reading> {
  const fields = fieldsOf(place, task);
  const work = async (session: Session): Promise<Reading> => {
    const sizes = await sizesOf(session, task, fields, ids);
    const taken: string[] = [];
    let bytes = 0;
    for (const id of ids) {
      const size = sizes.get(id) ?? 0;
      if (taken.length > 0 && bytes + size > mostBytes) {
        break;
      }
      taken.push(id);
      bytes += size;
    }
    const found = await nowOf(session, task, fields, taken);
    const open = found.filter((one) => fields.to.some((field) => isOpen(one, field)));
    const there = new Set(found.map(({ id }) => id));
    return {
      records: open.map((one) => ({
        id: one.id,
        values: Object.fromEntries([...one.from].map(([{ name }, value]) => [name, value])),
        seen: seenIn(one),
      })),
      rest: ids.slice(taken.length),
      kept: found.length - open.length,
      away: taken.filter((id) => !there.has(id)),
    };
  };
  return place.database.read(task.workspaceId, work, { statementMs });
}

/** A short text takes 2,048 bytes at most, so 1,000 records with three of them always fit. */
const mostShort = 3;
/** An ID and its quotes. */
const bytesOfLink = 39;

/** In bytes, by the ID of each record. Only what can be large is asked for. */
async function sizesOf(
  session: Session,
  { isInTrash }: CodeTask,
  { before, old, oldTable, from }: Fields,
  ids: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const { build, rows, jsonSize, workspaceId } = session;
  if (isInTrash) {
    const query = build.selectFrom("sys_trash").select(["record", jsonSize("values").as("size")]);
    const found = await rows(query.where("workspace_id", "=", workspaceId).where("record", "in", ids), {
      ...{ record: "id", size: "integer" },
    });
    return new Map(found.map(({ record, size }) => [String(record), Number(size)]));
  }
  const several = from.filter(pointsToSeveral);
  const columns = from
    .flatMap((field) => columnsFor(oldTable, field))
    .filter(({ form }) => form === "text" || form === "json");
  const sizes = new Map(ids.map((id) => [id, 0]));
  const add = (id: unknown, size: unknown) => sizes.set(String(id), (sizes.get(String(id)) ?? 0) + Number(size ?? 0));
  if (
    from.some(({ type }) => type === "text") ||
    columns.some(({ form }) => form === "json") ||
    columns.length > mostShort
  ) {
    const query = build
      .selectFrom(oldTable.name)
      .select("id")
      .select(({ fn }) =>
        columns.map(({ name, form }, at) =>
          (form === "json" ? jsonSize(name) : fn<number>("octet_length", [name])).as(`size${at}`),
        ),
      )
      .where("workspace_id", "=", workspaceId)
      .where("id", "in", ids);
    const shape = Object.fromEntries(columns.map((_, at): [string, "integer"] => [`size${at}`, "integer"]));
    for (const { id, ...own } of await rows(query, { id: "id", ...shape })) {
      Object.values(own).forEach((size) => void add(id, size));
    }
  }
  for (const field of several) {
    for (const [id, links] of await countOfLinks(session, before, { collection: old, field, ids })) {
      add(id, links * bytesOfLink);
    }
  }
  return sizes;
}

/** Those that are there, in the order of `ids`. */
async function nowOf(
  session: Session,
  task: CodeTask,
  fields: Fields,
  ids: readonly string[],
): Promise<readonly Now[]> {
  if (ids.length === 0) {
    return [];
  }
  const found = await (task.isInTrash ? inTrash(session, fields, ids) : inTable(session, fields, ids));
  return ids.flatMap((id) => found.get(id) ?? []);
}

async function inTable(session: Session, { table, old, oldTable, before, from, to }: Fields, ids: readonly string[]) {
  const { build, rows, workspaceId } = session;
  const links = new Map<Field, ReadonlyMap<string, readonly string[]>>();
  for (const field of from.filter(pointsToSeveral)) {
    links.set(field, await linksOfAll(session, before, { collection: old, field, ids }));
  }
  const read = await valuesOf(session, oldTable, ids, from);
  const made = await valuesOf(session, table, ids, to);
  const query = build
    .selectFrom(table.name)
    .select(["id", "version", byCodeColumn])
    .where("workspace_id", "=", workspaceId)
    .where("id", "in", ids);
  const shape = { id: "id", version: "integer", [byCodeColumn]: "json" } as const;
  const mapOf = (values: readonly { readonly field: Field; readonly value: Json }[] = []) =>
    new Map(values.map(({ field, value }) => [field, value]));
  return new Map(
    (await rows(query, shape)).map((row): [string, Now] => {
      const id = String(row.id);
      const values = (read.get(id) ?? []).map(({ field, value }) => ({
        field,
        value: (links.get(field)?.get(id) as Json | undefined) ?? value,
      }));
      const own = { from: mapOf(values), to: mapOf(made.get(id)), digests: Object(row[byCodeColumn] ?? {}) };
      return [id, { id, ...own, version: Number(row.version) }];
    }),
  );
}

/** A field that the release that deleted it did not know stands there by the name of its column. */
async function inTrash(
  { build, rows, workspaceId }: Session,
  { collection, table, oldTable, from, to }: Fields,
  ids: readonly string[],
) {
  const query = build
    .selectFrom("sys_trash")
    .select(["record", "version", "values", "columns"])
    .where("workspace_id", "=", workspaceId)
    .where("collection", "=", keyOf(collection))
    .where("record", "in", ids);
  const shape = { record: "id", version: "integer", values: "json", columns: "json" } as const;
  return new Map(
    (await rows(query, shape)).map((row): [string, Now] => {
      const [values, columns] = [{ ...Object(row.values) }, { ...Object(row.columns ?? {}) }];
      const valueIn = (own: Table, field: Field): Json => {
        if (Object.hasOwn(values, keyOf(field))) {
          return values[keyOf(field)];
        }
        const [first, second] = columnsFor(own, field).map(({ name, form }) =>
          Object.hasOwn(columns, name) ? fromOther(form, columns[name]) : null,
        );
        return valueFrom(field.type, first, second);
      };
      const id = String(row.record);
      const own = {
        from: new Map(from.map((field) => [field, valueIn(oldTable, field)])),
        to: new Map(to.map((field) => [field, valueIn(table, field)])),
        digests: Object(columns[byCodeColumn] ?? {}),
      };
      return [id, { id, ...own, row: { values, columns }, version: Number(row.version) }];
    }),
  );
}

/** A value as it will stand there, or the field that does not take it. */
function checkedValues(to: readonly Field[], values: CodeRecord["values"]) {
  const names = Object.keys(values);
  if (names.length !== to.length || !to.every(({ name }) => Object.hasOwn(values, name))) {
    return { ok: false } as const;
  }
  const checked = new Map<Field, Json>();
  for (const field of to) {
    const value = values[field.name] ?? null;
    const isNeeded = "required" in field && field.required === true;
    const isRight = value === null ? !isNeeded : !(value === "" && isNeeded) && checkValue(field as never, value).ok;
    if (!isRight) {
      return { ok: false, field: field.name } as const;
    }
    checked.set(field, value === null ? null : (asSaved(field, value) as Json));
  }
  return { ok: true, checked } as const;
}

interface Next {
  readonly now: Now;
  /** What changes, with what stands there now. */
  readonly changed: readonly { readonly field: Field; readonly old: Json; readonly value: Json }[];
  readonly digests: Digests;
}

export async function saveWorkedOut(place: CodePlace, task: CodeTask, records: readonly CodeRecord[]): Promise<Saved> {
  const fields = fieldsOf(place, task);
  const refused: { readonly id: string; readonly field?: string }[] = [];
  const given = records.flatMap(({ id, seen, values }) => {
    const read = checkedValues(fields.to, values);
    if (!read.ok) {
      refused.push({ id, ...(read.field !== undefined && { field: read.field }) });
      return [];
    }
    return [{ id, seen, checked: read.checked }];
  });
  if (given.length === 0) {
    return { done: [], again: [], away: [], refused };
  }
  const work = async (session: Session): Promise<Saved> => {
    const ids = given.map(({ id }) => id);
    // Whoever restores one locks its entry in the list of all records first.
    await session.lock(task.isInTrash ? "sys_record" : fields.table.name, ids);
    const there = new Map((await nowOf(session, task, fields, ids)).map((now) => [now.id, now]));
    const again: string[] = [];
    const next: Next[] = [];
    for (const { id, seen, checked } of given) {
      const now = there.get(id);
      if (now !== undefined && seenIn(now) !== seen) {
        again.push(id);
      } else if (now !== undefined) {
        next.push(nextOf(now, checked));
      }
    }
    await (task.isInTrash ? writeTrash(session, fields, next) : writeRecords(session, place, fields, next));
    return {
      done: next.map(({ now: { id } }) => ({
        id,
        hasValue: [...(given.find((one) => one.id === id)?.checked.values() ?? [])].some((value) => value !== null),
      })),
      ...{ again, away: ids.filter((id) => !there.has(id)), refused },
    };
  };
  return place.database.transaction(task.workspaceId, work, { statementMs });
}

function nextOf(now: Now, checked: ReadonlyMap<Field, Json>): Next {
  const open = [...checked].filter(([field]) => isOpen(now, field));
  const changed = open.flatMap(([field, value]) => {
    const old = now.to.get(field) ?? null;
    return plainForm(old) === plainForm(value) ? [] : [{ field, old, value }];
  });
  // One that is right already keeps its digest, so a run that goes on changes nothing twice.
  const fresh = open.flatMap(([field, value]): [string, string][] => {
    const digest = now.digests[keyOf(field)];
    return digest !== undefined && isDigestOf(digest, value) ? [] : [[keyOf(field), digestOf(value)]];
  });
  return { now, changed, digests: { ...now.digests, ...Object.fromEntries(fresh) } };
}

const isNew = ({ now, digests }: Next) => plainForm(now.digests) !== plainForm(digests);

/** As every change of a run: `version` rises, `edit_version` does not, and nobody is asked for a right. */
async function writeRecords(
  session: Session,
  { tables }: CodePlace,
  { collection, table }: Fields,
  next: readonly Next[],
): Promise<void> {
  const filledOf = ({ changed }: Next) => changed.map(({ field, value }) => ({ field, value }));
  const rows = next.filter(isNew).map((one) => ({
    id: one.now.id,
    values: { ...columnsOf(table, filledOf(one)), [byCodeColumn]: stored("json", one.digests) },
    raisesVersion: one.changed.length > 0,
  }));
  if ((await updateEach(session, table.name, rows)) !== rows.length) {
    throw new TypeError("A record that is locked was not there when it was written.");
  }
  await changeFoldsOfEach(
    session,
    tables,
    collection,
    next.map((one) => ({ id: one.now.id, filled: filledOf(one) })),
  );
  const changes = next.flatMap(({ now: { id, version }, changed }): RecordChange[] => {
    const fields = changed.map(({ field, old, value }) => ({ field, old, now: value }));
    return changed.length === 0 ? [] : [{ collection, id, kind: "update", version: version + 1, part: 0, fields }];
  });
  if (changes.length > 0) {
    const now = await session.now();
    const newId = () => newIdAt(new Date(now));
    const head = { id: newId(), now, newId, action, cause: "migration", caller: "" } as const;
    await writeHistory(session, head, [{ name: action }], changes);
  }
}

/**
 * Its version stays, and the history gets nothing: restoring gives it an entry. If the older release deleted it, the value stands there
 * by the name of its column, and that one would count when the record is restored. So it goes.
 */
async function writeTrash(
  { build, run, workspaceId }: Session,
  { table }: Fields,
  next: readonly Next[],
): Promise<void> {
  for (const { now, changed, digests } of next.filter(isNew)) {
    const { values = {}, columns = {} } = now.row ?? {};
    const worked = Object.fromEntries(changed.map(({ field, value }) => [keyOf(field), value]));
    const replaced = new Set(changed.flatMap(({ field }) => columnsFor(table, field).map(({ name }) => name)));
    const others = Object.fromEntries(Object.entries(columns).filter(([name]) => !replaced.has(name)));
    const own = {
      values: stored("json", { ...values, ...worked }),
      columns: stored("json", { ...others, [byCodeColumn]: digests }),
    };
    await run(
      build.updateTable("sys_trash").set(own).where("workspace_id", "=", workspaceId).where("record", "=", now.id),
    );
  }
}
