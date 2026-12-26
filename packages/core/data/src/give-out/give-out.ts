// Gives a thing to one booking at a time, at the end of an action, for all records that it changed. No way of saving goes
// around it: it begins with the list of changes from which the history is made.
import { stored } from "@unpublished/database";
import type { Collection, Field, Take } from "@unpublished/schema";
import { DataError } from "../error.ts";
import type { RecordChange } from "../history/history.ts";
import { type Place, tableIn, valuesOf } from "../save/save.ts";
import { inGroups } from "../statement-size.ts";
import { type Asking, mostAtOnce } from "./most-at-once.ts";
import { type Taken, type TakenTime, takenBy } from "./taken-by.ts";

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
/** One thing, with each changed record that took it before or takes it now. */
interface Wanted {
  readonly thing: string;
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

/** `at` is the time of the action. Throws if somebody else has a thing by now, and then nothing of the action is saved. */
export async function giveOut(place: Giving, at: string, runs: readonly RecordChange[]): Promise<void> {
  const changed = lookedAt(place, runs);
  if (changed.length === 0) {
    return;
  }
  const looked = await lookAt(place, at, changed);
  await removeOld(place, looked);
  const wanted = wantedIn(looked).filter(({ by }) => by.some(isAsking));
  const things = wanted.map(({ thing }) => thing).toSorted();
  if (things.length > 0) {
    checkCount(wanted);
    // Only one action at a time comes past this, until it is saved or undone. It is written and not only locked, because
    // the servers of a cluster notice two changes of one row, and know nothing of the locks of another server.
    await place.session.lock("sys_record", things);
    const { build, workspaceId } = place.session;
    const raised = build.updateTable("sys_record").set(({ eb }) => ({ turn: eb("turn", "+", 1) }));
    await place.session.run(raised.where("workspace_id", "=", workspaceId).where("id", "in", things));
    checkFree(wanted, await othersOf(place, wanted));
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

const partsOf = ({ thing, during }: Take) => [thing, ...(during === undefined ? [] : [during])];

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
    .select(["record", "entry", "thing", "starts_at", "ends_at"])
    .where("workspace_id", "=", workspaceId);
  const found = await rows(query.where("record", "in", ids), {
    ...{ record: "id", entry: "text", thing: "id", starts_at: "datetime", ends_at: "datetime" },
  });
  const all = found.map((row) => ({
    record: String(row.record),
    taken: { entry: String(row.entry), thing: String(row.thing), ...timeOf(row) },
  }));
  return new Map([...Map.groupBy(all, ({ record }) => record)].map(([id, own]) => [id, own.map(({ taken }) => taken)]));
}

const timeOf = ({
  starts_at: from,
  ends_at: to,
}: {
  readonly starts_at: unknown;
  readonly ends_at: unknown;
}): TakenTime => ({
  ...(from !== null && { startsAt: String(from) }),
  ...(to !== null && { endsAt: String(to) }),
});

async function removeOld({ session }: Giving, looked: readonly Looked[]): Promise<void> {
  const ids = looked.filter(({ before }) => before.length > 0).map(({ id }) => id);
  if (ids.length > 0) {
    const old = session.build.deleteFrom("sys_taken").where("workspace_id", "=", session.workspaceId);
    await session.run(old.where("record", "in", ids));
  }
}

function wantedIn(looked: readonly Looked[]): readonly Wanted[] {
  const each = looked.flatMap((record): readonly (Wanting & { readonly thing: string })[] => {
    const { before, now, restoredAt } = record;
    const things = new Set([...before, ...now].map(({ thing }) => thing));
    return [...things].map((thing) => ({
      ...{ thing, record, before: before.filter((one) => one.thing === thing) },
      ...{ now: now.filter((one) => one.thing === thing), ...(restoredAt !== undefined && { restoredAt }) },
    }));
  });
  return [...Map.groupBy(each, ({ thing }) => thing)].map(([thing, by]) => ({ thing, by }));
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
): Promise<ReadonlyMap<string, readonly TakenTime[]>> {
  const times = wanted.flatMap(({ by }) => by.flatMap(({ now }) => now));
  const starts = times.map(({ startsAt }) => startsAt).toSorted();
  const ends = times.map(({ endsAt }) => endsAt).toSorted();
  const [from, to] = [
    starts.includes(undefined) ? undefined : starts[0],
    ends.includes(undefined) ? undefined : ends.at(-1),
  ];
  const { build, rows, workspaceId } = session;
  const all = build
    .selectFrom("sys_taken")
    .select(["thing", "starts_at", "ends_at"])
    .where("workspace_id", "=", workspaceId)
    .where(
      "thing",
      "in",
      wanted.map(({ thing }) => thing),
    );
  // Only what touches the time from the first start to the last end that somebody asks for.
  const late =
    from === undefined
      ? all
      : all.where(({ or, eb }) => or([eb("ends_at", "is", null), eb("ends_at", ">", stored("datetime", from))]));
  const near =
    to === undefined
      ? late
      : late.where(({ or, eb }) => or([eb("starts_at", "is", null), eb("starts_at", "<", stored("datetime", to))]));
  const found = await rows(near, { thing: "id", starts_at: "datetime", ends_at: "datetime" });
  return new Map([...Map.groupBy(found, ({ thing }) => String(thing))].map(([thing, own]) => [thing, own.map(timeOf)]));
}

function checkFree(wanted: readonly Wanted[], others: ReadonlyMap<string, readonly TakenTime[]>): void {
  const refused: { readonly record: Looked; readonly entry: string }[] = [];
  for (const { thing, by } of wanted) {
    const taken = others.get(thing) ?? [];
    // Who it is matters only if there is too little for all of them together.
    for (const one of mostAtOnce(taken, by) > 1 ? by : []) {
      const beside = by.filter((other) => other !== one).flatMap(({ now }) => now);
      if (mostAtOnce([...taken, ...beside], [one]) > 1) {
        refused.push(...one.now.map(({ entry }) => ({ record: one.record, entry })));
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
    const values = group.map(({ record, entry, thing, startsAt, endsAt }) => ({
      ...{ workspace_id: session.workspaceId, record, entry, thing },
      ...{ starts_at: moment(startsAt), ends_at: moment(endsAt) },
    }));
    await session.run(session.build.insertInto("sys_taken").values(values));
  }
}
