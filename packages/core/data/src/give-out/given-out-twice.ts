// Counts what is given out twice already, before a collection with records begins to give something out.
import type { Json, Ref } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import type { Collection, Field, Model, Take } from "@unpublished/schema";
import { columnsOf } from "../find/find.ts";
import { type FillPlace, tableIn, valuesOf } from "../save/save.ts";
import { entryIn, statementMs, type TakeTask } from "./take-anew.ts";
import { fieldsOf, keyOf, type Taken, takenBy } from "./taken-by.ts";

export interface GivenOutTask {
  readonly workspaceId: string;
  /** The new ones. Those of the model that take the same things and count already are found here. */
  readonly entries: readonly Pick<TakeTask, "collection" | "entry">[];
  /** What the migration will write into each record that has no value there. */
  readonly fills?: readonly { readonly collection: Ref; readonly field: Ref; readonly value: Json }[];
}
interface Entry {
  readonly collection: Collection;
  readonly take: Take;
  readonly isNew: boolean;
}
/** What one record takes by one entry. */
export interface TakenOnce extends Taken {
  readonly record: string;
  readonly isNew: boolean;
}
type Place = Pick<FillPlace, "model" | "tables"> & Pick<GivenOutTask, "fills"> & { readonly session: Session };

/** So many things are looked at together, with all that is still taken of them. */
const mostThings = 500;

/**
 * How many records are part of a moment that is not over yet, and at which more is given out than there is. A moment counts only if
 * a new entry has a part in it: too much of what was given out before is no fault of this migration. `after` never counts,
 * because nobody promised that time when the records were made. `tables` are those that are there: a field without a column is
 * empty.
 */
export async function givenOutTwice(
  { database, model, tables }: FillPlace,
  { workspaceId, entries, fills = [] }: GivenOutTask,
): Promise<number> {
  const fresh = entries.map((one) => entryIn(model, one));
  const all = model.collections.flatMap((collection) =>
    (collection.takes ?? []).map((take) => ({
      ...entryIn(model, { collection, entry: take.id }),
      isNew: fresh.some((one) => one.take === take),
    })),
  );
  // A collection that this migration makes has no table and no records yet. And before its link is there, an entry takes nothing.
  const there = all.filter(
    ({ collection, take }) =>
      tables.some((table) => isSame(table.collection, collection)) &&
      columnOf(tables, collection, take.thing) !== undefined,
  );
  const records = new Set<string>();
  for (const [things, own] of Map.groupBy(there, (entry) => targetOf(model, entry))) {
    if (!own.some(({ isNew }) => isNew)) {
      continue;
    }
    let last: string | undefined;
    do {
      last = await database.read(
        workspaceId,
        async (session) => {
          const ids = await nextOf(session, tableIn(tables, things), last);
          for (const id of await twiceOf({ model, tables, fills, session }, things, ids, own)) {
            records.add(id);
          }
          return ids.length < mostThings ? undefined : ids.at(-1);
        },
        { statementMs },
      );
    } while (last !== undefined);
  }
  return records.size;
}

const isSame = (a: Ref, b: Ref) => a.owner === b.owner && a.id === b.id;

const columnOf = (tables: readonly Table[], collection: Collection, ref: Ref, place = 0) =>
  columnsOf(tableIn(tables, collection), ref)[place]?.name;

function targetOf({ collections }: Model, { collection, take }: Entry): Collection {
  const link = collection.fields.find((field) => isSame(field, take.thing));
  const target = link !== undefined && "target" in link ? link.target : undefined;
  const found = collections.find((one) => target !== undefined && isSame(one, target));
  if (found === undefined) {
    throw new TypeError("What an entry takes is no collection of its model.");
  }
  return found;
}

async function nextOf(session: Session, table: Table, last: string | undefined): Promise<readonly string[]> {
  const all = session.build.selectFrom(table.name).select("id").where("workspace_id", "=", session.workspaceId);
  const next = last === undefined ? all : all.where("id", ">", last);
  return (await session.rows(next.orderBy("id").limit(mostThings), { id: "id" })).map(({ id }) => String(id));
}

async function twiceOf(place: Place, things: Collection, ids: readonly string[], entries: readonly Entry[]) {
  const { session, tables } = place;
  const now = await session.now();
  const taken: TakenOnce[] = [];
  for (const { collection, take, isNew } of entries) {
    const { after: _, ...alone } = take;
    const own = { ...collection, takes: [alone] };
    const end = take.during && columnOf(tables, collection, take.during, 1);
    const found = await valuesOf(session, tableIn(tables, collection), ids, fieldsOf(own), {
      by: columnOf(tables, collection, take.thing) ?? "id",
      ...(end !== undefined && { endsAfter: { column: end, moment: now } }),
    });
    for (const [record, values] of found) {
      taken.push(...takenBy(own, filledIn(place, collection, values)).map((one) => ({ ...one, record, isNew })));
    }
  }
  const counted = things.fields.filter((field) => entries.some(({ take: { of } }) => of && isSame(of, field)));
  const numbers = new Map<string, number>();
  for (const [thing, values] of await valuesOf(session, tableIn(tables, things), ids, counted)) {
    for (const { field, value } of filledIn(place, things, values)) {
      numbers.set(keyOf({ thing, countsWith: `${field.owner}.${field.id}` }), Number(value));
    }
  }
  return [...Map.groupBy(taken, keyOf)].flatMap(([key, own]) => {
    const isOne = own.some(({ countsWith, value }) => countsWith === "thing" || value !== undefined);
    return [...recordsAbove(isOne ? 1 : (numbers.get(key) ?? 0), own, now)];
  });
}

/** Each record as it will be once the migration has filled it. */
const filledIn = (
  { fills = [] }: Place,
  collection: Collection,
  values: readonly { readonly field: Field; readonly value: Json }[],
) =>
  values.map(({ field, value }) => {
    const fill = fills.find((one) => isSame(one.collection, collection) && isSame(one.field, field));
    return { field, value: value ?? fill?.value ?? null };
  });

/** The records that are part of a moment from `now` on at which more than `most` is taken, and something by a new entry. */
export function recordsAbove(most: number, all: readonly TakenOnce[], now: string): ReadonlySet<string> {
  const first = Date.parse(now);
  const edges = all
    .filter(({ amount, endsAt }) => amount > 0 && (endsAt === undefined || Date.parse(endsAt) > first))
    .flatMap((one) => [
      { at: Math.max(first, one.startsAt === undefined ? first : Date.parse(one.startsAt)), one, sign: 1 },
      ...(one.endsAt === undefined ? [] : [{ at: Date.parse(one.endsAt), one, sign: -1 }]),
    ])
    .toSorted((a, b) => a.at - b.at);
  const found = new Set<string>();
  // Those that are there at the moment and not in `found` yet, so that each is looked at once.
  const open = new Set<TakenOnce>();
  let [given, fresh] = [0, 0];
  // All of one moment first: where one ends and the next one begins, they never meet.
  for (const together of Map.groupBy(edges, ({ at }) => at).values()) {
    for (const { one, sign } of together) {
      given += sign * one.amount;
      fresh += one.isNew ? sign : 0;
      open[sign > 0 ? "add" : "delete"](one);
    }
    if (given > most && fresh > 0) {
      for (const { record } of open) {
        found.add(record);
      }
      open.clear();
    }
  }
  return found;
}
