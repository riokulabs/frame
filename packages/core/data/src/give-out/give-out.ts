// Gives a thing to one booking at a time, at the end of an action, for all records that it changed. No way of saving goes
// around it: it begins with the list of changes from which the history is made.
import { stored } from "@unpublished/database";
import type { Collection, Field, Take } from "@unpublished/schema";
import { DataError } from "../error.ts";
import type { RecordChange } from "../history/history.ts";
import { type CommitHead, type Place, tableIn, valuesOf } from "../save/save.ts";
import { inGroups } from "../statement-size.ts";
import { type Asking, mostAtOnce } from "./most-at-once.ts";
import { type Taken, type TakenPart, takenBy } from "./taken-by.ts";

type Giving = Pick<Place, "model" | "tables" | "session">;
interface Changed {
  readonly id: string;
  readonly collection: Collection;
  readonly runs: readonly RecordChange[];
}
interface Looked extends Changed {
  readonly before: readonly Taken[];
  readonly now: readonly Taken[];
  readonly restoredAt?: string;
}
interface Wanting extends Asking {
  readonly record: Looked;
  readonly before: readonly Taken[];
  readonly now: readonly Taken[];
}
type Counted = Pick<Taken, "thing" | "countsWith" | "value">;
/** One thing, or one kind of what is in it, with each changed record that took of it before or takes of it now. */
interface Wanted extends Counted {
  readonly by: readonly Wanting[];
}

/** An action asks for so many things at most. Restoring has no such limit: whoever deleted it could not know. */
const mostThings = 20;

/** Somebody has it. The message and the code tell nothing of whom. */
export class TakenError extends DataError {
  /** The names of the fields of its entry, for each changed record that does not get what it asks for. */
  readonly refused: ReadonlyMap<string, readonly string[]>;

  constructor(refused: TakenError["refused"]) {
    super("allocation.taken", "It is taken.");
    this.refused = refused;
  }
}

/** Throws if somebody else has a thing by now, and then nothing of the action is saved. */
export async function giveOut(
  place: Giving,
  { now, waits }: Pick<CommitHead, "now" | "waits">,
  runs: readonly RecordChange[],
): Promise<void> {
  const changed = lookedAt(place, runs);
  if (changed.length === 0) {
    return;
  }
  const looked = await lookAt(place, now, changed);
  await removeOld(place, looked);
  const wanted = wantedIn(looked).filter(({ by }) => by.some(isAsking));
  const things = [...new Set(wanted.map(({ thing }) => thing))].toSorted();
  if (things.length > 0) {
    checkCount(wanted);
    // Only one action at a time comes past this, until it is saved or undone. It is written and not only locked, because
    // the servers of a cluster notice two changes of one row, and know nothing of the locks of another server.
    waits?.(true);
    await place.session.lock("sys_record", things);
    const { build, workspaceId } = place.session;
    const raised = build.updateTable("sys_record").set(({ eb }) => ({ turn: eb("turn", "+", 1) }));
    await place.session.run(raised.where("workspace_id", "=", workspaceId).where("id", "in", things));
    waits?.(false);
    checkFree(wanted, await othersOf(place, wanted), await numbersOf(place, wanted));
  }
  await writeTaken(place, looked);
}

/** Those that are new, gone or back, or of which something changed that says what they take. */
function lookedAt({ model }: Giving, runs: readonly RecordChange[]): readonly Changed[] {
  return [...Map.groupBy(runs, ({ id }) => id)].flatMap(([id, own]) => {
    const [first] = own;
    const collection = model.collections.find(
      (one) => one.owner === first?.collection.owner && one.id === first?.collection.id,
    );
    if (collection?.takes === undefined) {
      return [];
    }
    const isMeant = own.some(
      (run) => run.kind !== "update" || run.fields.some((one) => saysWhatIsTaken(collection, one)),
    );
    return isMeant ? [{ id, collection, runs: own }] : [];
  });
}

const partsOf = ({ thing, during, amount, value }: Take) =>
  [thing, during, amount, value].filter((part) => part !== undefined);

function saysWhatIsTaken(
  { takes = [], fields }: Collection,
  { field: changed, old, now }: RecordChange["fields"][number],
): boolean {
  const field = fields.find(({ owner, id }) => owner === changed.owner && id === changed.id);
  const isPart = takes.some((take) =>
    partsOf(take).some(({ owner, id }) => owner === changed.owner && id === changed.id),
  );
  const isCanceled = (value: unknown) =>
    field?.type === "state" && field.states.some(({ id, category }) => id === value && category === "canceled");
  return isPart || isCanceled(old) !== isCanceled(now);
}

async function lookAt(place: Giving, at: string, changed: readonly Changed[]): Promise<readonly Looked[]> {
  const before = await takenBefore(
    place,
    changed.filter(({ runs }) => runs[0]?.kind !== "create").map(({ id }) => id),
  );
  const now = new Map<string, readonly Taken[]>();
  for (const [collection, own] of Map.groupBy(changed, (one) => one.collection)) {
    const table = tableIn(place.tables, collection);
    const there = own.filter(({ runs }) => runs.at(-1)?.kind !== "delete").map(({ id }) => id);
    for (const [id, values] of await valuesOf(place.session, table, there, fieldsOf(collection))) {
      now.set(id, takenBy(collection, values));
    }
  }
  return changed.map((one) => ({
    ...one,
    ...{ before: before.get(one.id) ?? [], now: now.get(one.id) ?? [] },
    ...(isBack(one) && { restoredAt: at }),
  }));
}

/** It was deleted, or its link was, and it only gets back what it had. */
const isBack = ({ runs }: Changed) =>
  runs.some(({ kind }) => kind === "restore") || runs.every(({ isLinkedAgain }) => isLinkedAgain === true);

const fieldsOf = ({ takes = [], fields }: Collection): readonly Field[] =>
  fields.filter(
    ({ owner, id, type }) =>
      type === "state" || takes.some((take) => partsOf(take).some((one) => one.owner === owner && one.id === id)),
  );

async function takenBefore(
  { session }: Giving,
  ids: readonly string[],
): Promise<ReadonlyMap<string, readonly Taken[]>> {
  if (ids.length === 0) {
    return new Map();
  }
  const { build, rows, workspaceId } = session;
  const query = build
    .selectFrom("sys_taken")
    .select(["record", "entry", ...columns])
    .where("workspace_id", "=", workspaceId);
  const found = await rows(query.where("record", "in", ids), {
    ...{ record: "id", entry: "text", ...shape },
  });
  const all = found.map((row) => ({
    record: String(row.record),
    taken: { entry: String(row.entry), ...partOf(row) },
  }));
  return new Map([...Map.groupBy(all, ({ record }) => record)].map(([id, own]) => [id, own.map(({ taken }) => taken)]));
}

const columns = ["thing", "counts_with", "value", "amount", "starts_at", "ends_at"] as const;
const shape = {
  thing: "id",
  counts_with: "text",
  value: "text",
  amount: "integer",
  starts_at: "datetime",
  ends_at: "datetime",
} as const;

function partOf(row: Readonly<Record<keyof typeof shape, unknown>>): Omit<Taken, "entry"> {
  const { starts_at: from, ends_at: to } = row;
  return {
    ...{ thing: String(row.thing), countsWith: String(row.counts_with), amount: Number(row.amount) },
    ...(row.value !== null && { value: String(row.value) }),
    ...(from !== null && { startsAt: String(from) }),
    ...(to !== null && { endsAt: String(to) }),
  };
}

async function removeOld({ session }: Giving, looked: readonly Looked[]): Promise<void> {
  const ids = looked.filter(({ before }) => before.length > 0).map(({ id }) => id);
  if (ids.length > 0) {
    const old = session.build.deleteFrom("sys_taken").where("workspace_id", "=", session.workspaceId);
    await session.run(old.where("record", "in", ids));
  }
}

/** Only what has the same key is counted together: chairs with chairs, and never with the tables of the same room. */
const keyOf = ({ thing, countsWith, value = "" }: Counted) => `${thing} ${countsWith} ${value}`;

function wantedIn(looked: readonly Looked[]): readonly Wanted[] {
  const each = looked.flatMap((record): readonly (Wanting & Counted)[] => {
    const { before, now, restoredAt } = record;
    const kinds = new Map([...before, ...now].map((one) => [keyOf(one), one]));
    return [...kinds].map(([key, { thing, countsWith, value }]) => ({
      ...(value !== undefined && { value }),
      ...{ thing, countsWith, record, before: before.filter((one) => keyOf(one) === key) },
      ...{ now: now.filter((one) => keyOf(one) === key), ...(restoredAt !== undefined && { restoredAt }) },
    }));
  });
  return [...Map.groupBy(each, keyOf).values()].flatMap((by) => {
    const [first] = by;
    return first === undefined ? [] : [{ ...first, by }];
  });
}

/** Whether there is a moment at which it takes more than before. */
const isAsking = (one: Asking) => mostAtOnce([], [one]) > 0;

function checkCount(wanted: readonly Wanted[]): void {
  const asked = wanted.flatMap(({ by }) =>
    by.filter((one) => one.restoredAt === undefined && isAsking(one)).flatMap(({ now }) => now),
  );
  if (asked.length > mostThings) {
    throw new DataError("input.invalid", `One action asks for ${mostThings} things at most.`);
  }
}

/** What all other records take of these things. It begins after the raise, so it sees whoever was faster. */
async function othersOf(
  { session }: Giving,
  wanted: readonly Wanted[],
): Promise<ReadonlyMap<string, readonly TakenPart[]>> {
  const times = wanted.flatMap(({ by }) => by.flatMap(({ now }) => now));
  const starts = times.map(({ startsAt }) => startsAt).toSorted();
  const ends = times.map(({ endsAt }) => endsAt).toSorted();
  const [from, to] = [
    starts.includes(undefined) ? undefined : starts[0],
    ends.includes(undefined) ? undefined : ends.at(-1),
  ];
  const { build, rows, workspaceId } = session;
  const found: Omit<Taken, "entry">[] = [];
  // Seats have a value, and tents and chairs have none. Only a statement that asks for one of the two can use the whole index,
  // and does not read all bookings that a tent ever had.
  for (const own of Map.groupBy(wanted, ({ value }) => value === undefined).values()) {
    const values = [...new Set(own.flatMap(({ value }) => value ?? []))];
    const all = build
      .selectFrom("sys_taken")
      .select(columns)
      .where("workspace_id", "=", workspaceId)
      .where("thing", "in", [...new Set(own.map(({ thing }) => thing))])
      .where("counts_with", "in", [...new Set(own.map(({ countsWith }) => countsWith))]);
    const same = values.length === 0 ? all.where("value", "is", null) : all.where("value", "in", values);
    // Only what touches the time from the first start to the last end that somebody asks for.
    const late =
      from === undefined
        ? same
        : same.where(({ or, eb }) => or([eb("ends_at", "is", null), eb("ends_at", ">", stored("datetime", from))]));
    const near =
      to === undefined
        ? late
        : late.where(({ or, eb }) => or([eb("starts_at", "is", null), eb("starts_at", "<", stored("datetime", to))]));
    found.push(...(await rows(near, shape)).map(partOf));
  }
  return Map.groupBy(found, keyOf);
}

/**
 * How many there are, by the key of what is counted together. Of a thing that is taken as a whole there is one, and it is not in
 * here. This is read after the raise too, so it is the number of now, also if this very action has changed it.
 */
async function numbersOf(place: Giving, wanted: readonly Wanted[]): Promise<ReadonlyMap<string, number>> {
  const sought = wanted.flatMap(({ thing, countsWith, by }) => {
    const collection = by.flatMap(({ record }) => targetsOf(place, record.collection, countsWith)).at(0);
    return collection === undefined ? [] : [{ thing, collection }];
  });
  const numbers = new Map<string, number>();
  for (const [collection, own] of Map.groupBy(sought, (one) => one.collection)) {
    const isCounted = ({ owner, id }: Field) => wanted.some(({ countsWith }) => countsWith === `${owner}.${id}`);
    const things = [...new Set(own.map(({ thing }) => thing))];
    const fields = collection.fields.filter(isCounted);
    for (const [thing, values] of await valuesOf(place.session, tableIn(place.tables, collection), things, fields)) {
      for (const { field, value } of values) {
        numbers.set(keyOf({ thing, countsWith: `${field.owner}.${field.id}` }), Number(value));
      }
    }
  }
  return numbers;
}

/** The collections of the things that an entry with this field in `of` takes. */
function targetsOf({ model }: Giving, { takes = [], fields }: Collection, countsWith: string): readonly Collection[] {
  return takes.flatMap(({ thing, of }) => {
    const link = fields.find(({ owner, id }) => owner === thing.owner && id === thing.id);
    if (of === undefined || `${of.owner}.${of.id}` !== countsWith || link?.type !== "relation" || !("target" in link)) {
      return [];
    }
    const { target } = link;
    return model.collections.filter(({ owner, id }) => owner === target?.owner && id === target.id);
  });
}

function checkFree(
  wanted: readonly Wanted[],
  others: ReadonlyMap<string, readonly TakenPart[]>,
  numbers: ReadonlyMap<string, number>,
): void {
  const refused: { readonly record: Looked; readonly entry: string }[] = [];
  for (const one of wanted) {
    const { by, countsWith, value } = one;
    const taken = others.get(keyOf(one)) ?? [];
    const most = countsWith === "thing" || value !== undefined ? 1 : (numbers.get(keyOf(one)) ?? 0);
    // Who it is matters only if there is too little for all of them together.
    for (const asking of mostAtOnce(taken, by) > most ? by : []) {
      const beside = by.filter((other) => other !== asking).flatMap(({ now }) => now);
      if (mostAtOnce([...taken, ...beside], [asking]) > most) {
        refused.push(...asking.now.map(({ entry }) => ({ record: asking.record, entry })));
      }
    }
  }
  if (refused.length > 0) {
    // Of several entries the first by its ID, so that the same request always hears the same.
    const first = refused.toSorted((a, b) => (a.entry < b.entry ? 1 : -1));
    throw new TakenError(new Map(first.map(({ record, entry }) => [record.id, namesOf(record.collection, entry)])));
  }
}

function namesOf({ takes = [], fields }: Collection, entry: string): readonly string[] {
  const take = takes.find(({ id }) => id === entry);
  const parts = take === undefined ? [] : partsOf(take);
  return parts.flatMap(({ owner, id }) => fields.find((one) => one.owner === owner && one.id === id)?.name ?? []);
}

async function writeTaken({ session }: Giving, looked: readonly Looked[]): Promise<void> {
  const moment = (value: string | undefined) => (value === undefined ? null : stored("datetime", value));
  const rows = looked.flatMap(({ id: record, collection: { owner }, now }) =>
    now.map((one) => ({ record, ...one, entry: `${owner}.${one.entry}` })),
  );
  for (const group of inGroups(rows, (row) => row)) {
    const values = group.map(({ record, entry, thing, countsWith, value = null, amount, startsAt, endsAt }) => ({
      ...{ workspace_id: session.workspaceId, record, entry, thing, counts_with: countsWith, value, amount },
      ...{ starts_at: moment(startsAt), ends_at: moment(endsAt) },
    }));
    await session.run(session.build.insertInto("sys_taken").values(values));
  }
}
