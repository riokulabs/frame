// Fits the records from the trash to what is there now, and writes them back into their tables.
import { decide, type Principal } from "@unpublished/access";
import type { Json } from "@unpublished/contracts";
import { byCodeColumn, DatabaseError, type Session, stored, type Table, tryAgain } from "@unpublished/database";
import { collectionIn, type Field, nameIn, pointsToSeveral } from "@unpublished/schema";
import { mayChangeAll, namedIn, orderOf } from "../delete/delete.ts";
import { DataError, RaisedDataError } from "../error.ts";
import { columnsOf as columnsFor } from "../find/find.ts";
import {
  type About,
  addLinks,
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
  /** Of the fields with several links, those whose target is gone. */
  readonly lost: readonly { readonly field: Field; readonly targets: readonly string[] }[];
  /** What a migration has noted of the values that its code worked out. */
  readonly byCode?: Json;
}
type Filled = NextRecord["filled"][number];

/** Empties each link whose target is gone. Each target that is there is locked, so it stays until the end. */
export async function fitted(restoring: Restoring, all: readonly FromTrash[]): Promise<readonly Fitted[]> {
  const own = new Set(all.map(({ record }) => record.id));
  const outside = all.flatMap(({ record }) =>
    record.filled.filter((one) => isLink(one) && !own.has(String(one.value))),
  );
  const there = await targetsOf(restoring, outside);
  const linked = await linkedOf(
    restoring,
    all.flatMap(({ record }) => record.filled),
    own,
  );
  return all.map(({ row, record, hidden, given }) => {
    const isGone = (one: Filled) => isLink(one) && !own.has(String(one.value)) && !there.has(String(one.value));
    const gone = record.filled.filter(isGone);
    const needed = gone.filter(({ field }) => "required" in field && field.required).map(({ name }) => name);
    if (needed.length > 0) {
      const message = `A record of ${record.collection.name} cannot come back: what it points to is gone.`;
      throw new RaisedDataError("data.conflict", message, needed);
    }
    return {
      record: {
        ...{ collection: record.collection, id: record.id, wasThere: true },
        system: { ...record.system, version: row.version + 1 },
        filled: record.filled.map((one) =>
          pointsToSeveral(one.field)
            ? { ...one, value: linksOf(one).filter((id) => linked.has(id)) }
            : isGone(one)
              ? { ...one, value: null }
              : one,
        ),
      },
      emptied: gone.map(({ field, value }) => ({ field, value: value as Json })),
      lost: record.filled.flatMap((one) => {
        const targets = linksOf(one).filter((id) => !linked.has(id));
        return targets.length > 0 ? [{ field: one.field, targets }] : [];
      }),
      ...{ hidden, given },
      ...(row.columns?.[byCodeColumn] !== undefined && { byCode: row.columns[byCodeColumn] }),
    };
  });
}

const isLink = ({ field, value }: Filled) => field.type === "relation" && !pointsToSeveral(field) && value !== null;
const linksOf = ({ field, value }: Filled) => (pointsToSeveral(field) ? (value as readonly string[]) : []);

/**
 * Those that are there, or come back too. None is locked: there can be very many, and the row of a link makes the server look
 * once more. If one went in between, the action begins again.
 */
async function linkedOf(
  { model, tables, session }: Restoring,
  filled: readonly Filled[],
  own: ReadonlySet<string>,
): Promise<ReadonlySet<string>> {
  const there = new Set(own);
  for (const [field, all] of Map.groupBy(filled, (one) => one.field)) {
    const ids = [...new Set(all.flatMap(linksOf))].filter((id) => !own.has(id));
    if (pointsToSeveral(field) && ids.length > 0) {
      for (const id of await thereIn(session, tableIn(tables, collectionIn(model, field.target)), ids)) {
        there.add(id);
      }
    }
  }
  return there;
}

/** For one statement. A server takes 65,535 values. */
const mostIds = 50_000;

async function thereIn({ build, rows, workspaceId }: Session, table: Table, ids: readonly string[]) {
  const query = build.selectFrom(table.name).select("id").where("workspace_id", "=", workspaceId);
  const there: string[] = [];
  for (let from = 0; from < ids.length; from += mostIds) {
    const found = await rows(query.where("id", "in", ids.slice(from, from + mostIds)), { id: "id" });
    there.push(...found.map(({ id }) => String(id)));
  }
  return there;
}

async function targetsOf({ model, tables, session, locks }: Restoring, links: readonly Filled[]) {
  const wanted = links.flatMap(({ field, value }) =>
    field.type === "relation" ? [{ collection: collectionIn(model, field.target), id: String(value) }] : [],
  );
  await locks(wanted);
  const there = new Set<string>();
  for (const [collection, targets] of Map.groupBy(wanted, (one) => one.collection)) {
    const ids = [...new Set(targets.map(({ id }) => id))];
    for (const id of await thereIn(session, tableIn(tables, collection), ids)) {
      there.add(id);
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
        throw new RaisedDataError("access.denied", message, isShown ? [name] : []);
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
  const live = { state: "live", ended_at: null };
  const entries = build.updateTable("sys_record").set(live).where("workspace_id", "=", workspaceId);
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
  await writeByCode(session, tables, all);
  await writeLinksBack(session, tables, all);
}

/** Without it, a value that code worked out would count as one that a person entered. */
async function writeByCode(session: Session, tables: readonly Table[], all: readonly Fitted[]): Promise<void> {
  const { build, workspaceId } = session;
  const noted = all.filter(({ byCode }) => byCode !== undefined);
  for (const [collection, own] of Map.groupBy(noted, ({ record }) => record.collection)) {
    const { name } = tableIn(tables, collection);
    if (await session.hasColumn(name, byCodeColumn)) {
      for (const { record, byCode = null } of own) {
        const change = build.updateTable(name).set({ [byCodeColumn]: stored("json", byCode) });
        await session.run(change.where("workspace_id", "=", workspaceId).where("id", "=", record.id));
      }
    }
  }
}

/** Only now that every record is back, because two of them can point to each other. */
async function writeLinksBack(session: Session, tables: readonly Table[], all: readonly Fitted[]): Promise<void> {
  const filled = all.flatMap(({ record: { collection, id, filled: own } }) =>
    own.map((one) => ({ collection, field: one.field, links: linksOf(one).map((target) => ({ id, target })) })),
  );
  for (const [field, own] of Map.groupBy(filled, (one) => one.field)) {
    const [first] = own;
    if (first !== undefined && pointsToSeveral(field)) {
      const links = own.flatMap((one) => one.links);
      await addLinks(session, tables, { collection: first.collection, field }, links).catch((error: unknown) => {
        throw error instanceof DatabaseError && error.code === "database.reference" ? tryAgain() : error;
      });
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
