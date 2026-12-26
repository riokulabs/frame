// Fits the records from the trash to what is there now, and writes them back into their tables.
import { decide, type Principal } from "@unpublished/access";
import type { Json } from "@unpublished/contracts";
import { type Session, type Table, tryAgain } from "@unpublished/database";
import { collectionIn, type Field, nameIn } from "@unpublished/schema";
import { mayChangeAll, namedIn, orderOf } from "../delete/delete.ts";
import { DataError } from "../error.ts";
import { columnsOf as columnsFor } from "../find/find.ts";
import {
  type About,
  columnsOf,
  loadedWithLinks,
  type NextRecord,
  type Restoring,
  tableIn,
  writeRows,
} from "../save/save.ts";
import type { Trashed } from "./from-trash.ts";

interface FromTrash {
  readonly row: Trashed;
  readonly record: NextRecord;
  /** What a disabled plugin left. Nobody sees it, and it goes back into its columns. */
  readonly hidden: NextRecord["filled"];
  /** The values that it did not have when it was deleted. */
  readonly given: readonly { readonly field: Field; readonly value: Json }[];
}
export interface Fitted extends Pick<FromTrash, "hidden" | "given"> {
  /** As it comes back. */
  readonly record: NextRecord;
  /** The links whose target is gone, with what they had. */
  readonly emptied: readonly { readonly field: Field; readonly value: Json }[];
}
type Filled = NextRecord["filled"][number];

/** Empties each link whose target is gone. Each target that is there is locked, so it stays until the end. */
export async function fitted(restoring: Restoring, all: readonly FromTrash[]): Promise<readonly Fitted[]> {
  const own = new Set(all.map(({ record }) => record.id));
  const outside = all.flatMap(({ record }) =>
    record.filled.filter((one) => isLink(one) && !own.has(String(one.value))),
  );
  const there = await targetsOf(restoring, outside);
  return all.map(({ row, record, hidden, given }) => {
    const isGone = (one: Filled) => isLink(one) && !own.has(String(one.value)) && !there.has(String(one.value));
    const gone = record.filled.filter(isGone);
    const needed = gone.filter(({ field }) => "required" in field && field.required).map(({ name }) => name);
    if (needed.length > 0) {
      const message = `A record of ${record.collection.name} cannot come back: what it points to is gone.`;
      throw new DataError("data.conflict", message, needed);
    }
    return {
      record: {
        ...{ collection: record.collection, id: record.id, wasThere: true },
        system: { ...record.system, version: row.version + 1 },
        filled: record.filled.map((one) => (isGone(one) ? { ...one, value: null } : one)),
      },
      emptied: gone.map(({ field, value }) => ({ field, value: value as Json })),
      ...{ hidden, given },
    };
  });
}

const isLink = ({ field, value }: Filled) => field.type === "relation" && value !== null;

async function targetsOf({ model, tables, session, locks }: Restoring, links: readonly Filled[]) {
  const wanted = links.flatMap(({ field, value }) =>
    field.type === "relation" ? [{ collection: collectionIn(model, field.target), id: String(value) }] : [],
  );
  await locks(wanted);
  const there = new Set<string>();
  for (const [collection, targets] of Map.groupBy(wanted, (one) => one.collection)) {
    const query = session.build
      .selectFrom(tableIn(tables, collection).name)
      .select("id")
      .where("workspace_id", "=", session.workspaceId);
    const ids = [...new Set(targets.map(({ id }) => id))];
    for (const { id } of await session.rows(query.where("id", "in", ids), { id: "id" })) {
      there.add(String(id));
    }
  }
  return there;
}

/**
 * Whoever restores a record without its team, or with a value that it did not have, could open it to more people. So where
 * rights depend on such a field, it takes the right to change it on every record.
 */
export async function checkChanged(
  restoring: Restoring,
  { part, bearers }: Pick<About, "part" | "bearers">,
  all: readonly (Fitted & { readonly last: NextRecord })[],
): Promise<void> {
  const { access, catalog } = restoring;
  const isNamed = namedIn(catalog, part);
  for (const { record, emptied, given, last } of all) {
    const { collection } = record;
    for (const { field } of [...emptied, ...given]) {
      const name = nameIn(collection, field);
      const isAsked =
        access.uses({ collection, field }) && !isNamed(collection.name) && !isNamed(`${collection.name}.${name}`);
      if (isAsked && !mayChangeAll(access, bearers, { from: collection, field })) {
        const isShown = await mayRead(restoring, bearers, last, field);
        const message = `Rights depend on a field of ${collection.name} that comes back with another value. This needs the right to read all of ${collection.name} and to change this field.`;
        throw new DataError("access.denied", message, isShown ? [name] : []);
      }
    }
  }
}

async function mayRead(restoring: Restoring, bearers: readonly Principal[], record: NextRecord, field: Field) {
  const rule = restoring.access.ruleOf(bearers, `${record.collection.name}.read`);
  const loaded = await loadedWithLinks(restoring, bearers, record, rule);
  return decide({ rule, reading: "new record", record: loaded, after: "no change", fields: [field] }).ok;
}

/**
 * In the opposite order of a deletion: what a record points to is there first. In a circle, one link is filled last. A record
 * that points only to itself needs none for that: its link is right as soon as its row is there.
 */
export async function writeBack({ session, tables, past }: Restoring, all: readonly Fitted[]): Promise<void> {
  const { build, workspaceId } = session;
  const { loosened, steps } = orderOf(
    all.map(({ record, hidden }) => ({
      ...{ collection: record.collection, id: record.id, record, hidden },
      values: new Map(record.filled.map(({ field, value }) => [field, value as Json])),
    })),
  );
  const late = loosened.flatMap((one) => {
    const target = all
      .find(({ record }) => record.id === one.id)
      ?.record.filled.find(({ field }) => field === one.field);
    return target?.value === one.id ? [] : [{ ...one, target: target?.value }];
  });
  const isLate = (id: string, field: Field) => late.some((one) => one.id === id && one.field === field);
  const entries = build.updateTable("sys_record").set({ state: "live" }).where("workspace_id", "=", workspaceId);
  const ids = all.map(({ record }) => record.id);
  await session.run(entries.where("id", "in", ids));
  const wide = past?.tables ?? tables;
  for (const [collection, own] of steps
    .toReversed()
    .flatMap((step) => [...Map.groupBy(step, (one) => one.collection)])) {
    const left = await withoutTaken(
      session,
      tableIn(wide, collection),
      own.map(({ hidden }) => hidden),
    );
    const records = own.map(({ id, record }, index) => ({
      ...record,
      filled: [
        ...record.filled.map((one) => (isLate(id, one.field) ? { ...one, value: null } : one)),
        ...(left[index] ?? []),
      ],
    }));
    await writeRows(session, wide, records).catch((error: unknown) => {
      const isShown = own.some(({ record }) =>
        record.filled.some(({ name }) => isConflict(error) && error.fields.includes(name)),
      );
      // Somebody took it a moment ago. The next time it is left out, and nobody hears of the field.
      throw isConflict(error) && !isShown && left.some((one) => one.length > 0) ? tryAgain() : error;
    });
  }
  for (const { collection, id, field, target } of late) {
    const table = tableIn(tables, collection);
    const [column] = columnsFor(table, field);
    if (column !== undefined) {
      const change = build.updateTable(table.name).set({ [column.name]: target });
      await session.run(change.where("workspace_id", "=", workspaceId).where("id", "=", id));
    }
  }
}

const isConflict = (error: unknown): error is DataError => error instanceof DataError && error.code === "data.conflict";

/**
 * Nobody could repair a hidden value, so one that has to be unique and is taken by now is left out. As long as none is, each
 * field is asked for once, however many records there are. Two of these records can have the same value too, if it did not
 * have to be unique when they were deleted: then the first one keeps it.
 */
async function withoutTaken(
  session: Session,
  table: Table,
  all: readonly NextRecord["filled"][],
): Promise<readonly NextRecord["filled"][]> {
  const unique = all.flat().filter(({ field, value }) => "unique" in field && field.unique === true && value !== null);
  const taken = new Set<Filled>();
  for (const own of Map.groupBy(unique, ({ field }) => field).values()) {
    const byValue = [...Map.groupBy(own, ({ value }) => JSON.stringify(value)).values()];
    byValue.forEach(([, ...later]) => {
      later.forEach((one) => {
        taken.add(one);
      });
    });
    const alike = byValue.flatMap((same) => same.slice(0, 1));
    if (await isAnyTaken(session, table, alike)) {
      for (const one of alike) {
        if (alike.length === 1 || (await isAnyTaken(session, table, [one]))) {
          taken.add(one);
        }
      }
    }
  }
  return all.map((own) => own.filter((one) => !taken.has(one)));
}

/** All of them are values of one field. */
async function isAnyTaken({ build, rows, workspaceId }: Session, table: Table, alike: readonly Filled[]) {
  const columns = alike.flatMap((one) => Object.entries(columnsOf(table, [one])).slice(0, 1));
  const [name] = columns[0] ?? [];
  if (name === undefined) {
    return false;
  }
  const values = columns.map(([, value]) => value);
  const query = build.selectFrom(table.name).select("id").where("workspace_id", "=", workspaceId);
  return (await rows(query.where(name, "in", values).limit(1), { id: "id" })).length > 0;
}

/** The records have left the trash, and so have the links that they lost. */
export async function clearTrash({ session }: Restoring, deletion: string, all: readonly Fitted[]): Promise<void> {
  const { build, workspaceId } = session;
  const ids = all.map(({ record }) => record.id);
  const links = build.deleteFrom("sys_trash_link").where("workspace_id", "=", workspaceId);
  await session.run(links.where("deletion", "=", deletion).where("target", "in", ids));
  const rows = build.deleteFrom("sys_trash").where("workspace_id", "=", workspaceId);
  await session.run(rows.where("record", "in", ids));
}
