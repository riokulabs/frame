// One try of one action, inside its transaction (RFC 24 rules 26, 32 to 34 and 42 to 44).
import type { Access, Asker, Principal } from "@unpublished/access";
import type {
  CatalogAction,
  Json,
  ReadCollection,
  Collection as Records,
  RecordValues,
  Seen,
} from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import { type Collection, type Model, pointsToSeveral } from "@unpublished/schema";
import { notYet, RaisedDataError } from "../error.ts";
import { findingIn, type MarkKey } from "../find/find.ts";
import { atOnce, holdingOver } from "../held-writes.ts";
import { type Collected, collect, type KeptFor, type RecordChange, writeHistory } from "../history/history.ts";
import {
  type About,
  mostRecords,
  type ReadPast,
  type Remove,
  type Removed,
  type Restore,
  type Updating,
  update,
} from "./apply.ts";
import { create } from "./create.ts";
import { eventsOf, mostEvents } from "./events.ts";
import { finalsOf } from "./finals.ts";
import { getWith } from "./get.ts";
import { happenedIn } from "./happened.ts";
import { writeJobs } from "./jobs.ts";
import { knownIn, recordOf } from "./known.ts";
import { loadNamed, locksOf, type Place } from "./lock.ts";
import type { LockedRow } from "./lock-with-who.ts";
import { lookedUpIn } from "./looked-up.ts";
import { openToCore } from "./of-core.ts";
import { collectionIn, isChangeableIn, readableIn, type StoredPast } from "./places.ts";
import { outOfReach } from "./reach.ts";
import { type NewRecord, type NextRecord, readableOf, restrictedOf } from "./rights.ts";
import type { Change, ChangePart, CommitHead, Emitted, PartAccess, Save } from "./save.ts";
import { type Move, moveOf } from "./transition.ts";
import { type PartOf, sightings } from "./versions.ts";

interface Options {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Pick<Access, "ruleOf" | "pastOf" | "everywhere" | "uses" | "wholly">;
  /** Says which records an action changes, so that they are locked first. */
  readonly catalog: readonly CatalogAction[];
  /** For the pages that code finds. Without them, a mark is good only as long as this process runs. */
  readonly markKeys?: readonly MarkKey[] | undefined;
  /** By which clock jobs are due, in the test of an app. Absent: by that of the database, as in every running app. */
  readonly jobsNow?: (() => Date) | undefined;
  /** For records in the trash. Without it, one that has other fields than the model is refused. */
  readonly past?: StoredPast | undefined;
  /** How long the history is shown. */
  readonly keptFor?: KeptFor | undefined;
}

type GiveOut = (
  place: Pick<Place, "model" | "tables" | "session">,
  head: Pick<CommitHead, "now" | "waits">,
  runs: readonly RecordChange[],
) => Promise<void>;

interface WrittenRecord {
  readonly kind: "create" | "update" | "delete" | "restore";
  readonly record: NextRecord;
}

/** What one try has done so far, in memory. */
interface Try extends Updating {
  readonly access: Options["access"];
  readonly remove: Remove;
  readonly restore: Restore;
  readonly historyOf: ReadPast;
  readonly markKeys?: Options["markKeys"];
  /** By ID, each new and each changed record as it is now. */
  readonly written: Map<string, WrittenRecord>;
  /** By ID and bearers, whom the input or a change gave a record. */
  readonly givenTo: Set<string>;
  /** Everything that changes something goes through here, so that the history has all of it. */
  readonly during: <T>(work: () => Promise<T>) => Promise<T>;
  /** Changes of one record come one after another, also if the code waits for none of them: each begins with the last. */
  readonly inTurn: <T>(id: string, work: () => Promise<T>) => Promise<T>;
  /** After all changes that have begun, and before those that begin later: a deletion can reach any record. */
  readonly alone: <T>(work: () => Promise<T>) => Promise<T>;
}

/**
 * Begins each try with nothing in memory. `session` has to be that of a transaction. `others` come from outside, because
 * deleting, restoring and giving out need much of what stands in this folder. `access` can be that of one try, and
 * `locked` what that has locked already.
 */
export function savesOf(
  options: Options,
  others: {
    readonly remove: Remove;
    readonly restore: Restore;
    readonly giveOut: GiveOut;
    readonly historyOf: ReadPast;
  },
): (session: Session, head: CommitHead, access?: Options["access"], locked?: LockedRow) => Save {
  const { model } = options;
  return (given, head, access = options.access, locked = undefined) => {
    const session = holdingOver(given);
    const place = { ...options, access, session };
    const seen = sightings();
    const { checkMany, ...history } = counting(collect());
    const finals = finalsOf(place);
    const written: Try["written"] = new Map();
    const known = knownIn(place, locked);
    /** Who was allowed to read a record when the action began. Of one that is deleted, nobody could ask any more. */
    const loadedBy = new Set<string>();
    /** Whom the input, or a change, gave a record. The others stand in `seen`. */
    const givenTo = new Set<string>();
    const parts: ChangePart[] = [];
    const bearersOf: (readonly Principal[])[] = [];
    /** Those of the transitions. */
    const moved: Emitted[] = [];
    const { during, end } = untilEnd();
    const late = new Set<string>();
    const lookedUp = lookedUpIn();
    const locks = seen.noting(locksOf(place, known));
    // Only what the request itself asked for: nobody else waits for its result.
    const putOf = ({ asked }: PartOf) => (asked ? session.hold : atOnce(session));
    const own: Try = {
      ...place,
      head,
      history,
      locks,
      seen,
      finals,
      written,
      known,
      during,
      ...turns(),
      ...{ late, lookedUp, givenTo, putOf },
      ...{ remove: others.remove, restore: others.restore, historyOf: others.historyOf },
    };
    const hasRead: Save["hasRead"] = ({ id, readers }) => {
      const own = byReaders(id, readers);
      return givenTo.has(own) || seen.readersOf(id).some((place) => byReaders(id, bearersOf[place] ?? []) === own);
    };
    const save: Save = {
      hasRead,
      part(part, bearers): PartAccess {
        let repeated = false;
        const about = { name: part.name, place: parts.push(part) - 1, asked: part.asked === true };
        bearersOf.push(bearers);
        if (!about.asked) {
          lookedUp.forget();
        }
        seen.began(about);
        const onRepeated = () => {
          repeated = true;
        };
        const data = (name: string) => {
          const collection = readableIn(model, name);
          const reading = readsOf({ ...own, asker: part.by }, collection, about, bearers);
          return isChangeableIn(model, name, about)
            ? { ...reading, ...changesOf({ ...own, onRepeated }, collection, about, bearers) }
            : { ...onlyRead(reading, name), ...noChangesOf(name) };
        };
        return {
          place: about.place,
          data,
          get repeated() {
            return repeated;
          },
          async move(name, id, transition, values, given = {}) {
            const collection = collectionIn(model, name);
            const move = moveOf(collection, transition);
            const answer = await changed(own, { collection, part: about, bearers, id, move }, values, given);
            moved.push(...eventsIn(collection, move, { record: id, part: about.place }));
            return answer;
          },
          restore: (name, id) => restored(own, { collection: collectionIn(model, name), part: about, bearers, id }),
        };
      },
      async load(named, { areFound = false } = {}) {
        const since = seen.now();
        const loaded = await loadNamed({ ...place, known }, own.locks, { action: head.action, areFound }, named);
        const { locked, asked } = loaded;
        if (loaded.late !== undefined) {
          late.add(loaded.late);
        }
        seen.loaded(locked, since);
        asked.forEach(finals.asked);
        // What is to be restored was not looked up here.
        lookedUp.found(named.filter(({ isSent, restoredAt }) => isSent === true && restoredAt === undefined));
        for (const { id, readers } of named) {
          loadedBy.add(byReaders(id, readers));
        }
        for (const { id, readers } of named.filter(({ restoredAt }) => restoredAt === undefined)) {
          givenTo.add(byReaders(id, readers));
        }
      },
      missing: (named) => outOfReach(session, place, named),
      changed: (readers) =>
        [...written.values()].flatMap((one) =>
          changeFor(access, readers, one, loadedBy.has(byReaders(one.record.id, readers))),
        ),
      async end(events, jobs = [], follow) {
        end();
        checkMany();
        await finals.check();
        const runs = history.runs();
        if (moved.length + events.length > mostEvents) {
          throw new RangeError(`One action names ${mostEvents} events at most, with those of its steps.`);
        }
        const deleted = (id: string) => {
          const last = written.get(id);
          return last?.kind === "delete" ? last.record : undefined;
        };
        const told = await eventsOf(place, { bearers: bearersOf, runs, deleted, hasRead }, [...moved, ...events]);
        await follow?.(happenedIn(model, runs, told, parts), session.settle);
        // No code of an app or a plugin runs after this: whoever asks for the same thing waits until this is saved.
        await others.giveOut(place, head, runs);
        if (runs.length + told.length > 0) {
          await writeHistory(session, head, parts, runs, told, session.hold);
        }
        await writeJobs(session, head.newId, jobs, options.jobsNow, session.hold);
        await session.settle();
      },
    };
    return openToCore(save, {
      ...{ session, head, during },
      add(change) {
        if (parts.length === 0) {
          throw new TypeError("No part of the action has begun, so the history could not say who changed this.");
        }
        history.add({ ...change, part: parts.length - 1 });
      },
    });
  };
}

/** The same people with the same roles. */
const byReaders = (id: string, readers: readonly Principal[]) => `${id} ${JSON.stringify(readers)}`;

/** Each record counts once. The code of an action can catch the refusal, so the end gives it again. */
function counting(history: Collected): Collected & { readonly checkMany: () => void } {
  const changed = new Set<string>();
  const checkMany = () => {
    if (changed.size > mostRecords) {
      throw new RaisedDataError("data.too_many_records", `One action changes ${mostRecords} records at most.`);
    }
  };
  return {
    ...history,
    checkMany,
    add(change) {
      changed.add(change.id);
      checkMany();
      history.add(change);
    },
  };
}

const eventsIn = ({ name }: Collection, { transition: { event } }: Move, about: Omit<Emitted, "name">): Emitted[] =>
  event === undefined ? [] : [{ name: `${name}.${event}`, ...about }];

function untilEnd(): Pick<Try, "during"> & { readonly end: () => void } {
  let hasEnded = false;
  let running = 0;
  return {
    async during(work) {
      if (hasEnded) {
        throw new TypeError("This action has ended, and its history is written. It can change nothing more.");
      }
      running += 1;
      try {
        return await work();
      } finally {
        running -= 1;
      }
    },
    end() {
      hasEnded = true;
      if (running > 0) {
        throw new TypeError(
          "A record is still being saved, so the history would not have it. Write await before each call.",
        );
      }
    },
  };
}

type Reads = Omit<Records, keyof Changes>;
/** Everything in `data.ticket` that changes a record. */
type Changes = Omit<Records, keyof ReadCollection>;

const refused = (name: string) => async () => {
  throw new TypeError(`Only the actions of the core change ${name}.`);
};
/** Each has to stand here, so one that comes later is not open by itself. */
const noChangesOf = (name: string): Changes => ({
  create: refused(name),
  update: refused(name),
  delete: refused(name),
  add: refused(name),
});
/** A lock is only for a change. */
const onlyRead = (reading: Reads, name: string): Reads => ({
  ...reading,
  get: async (id, options) => (options?.lock ? refused(name)() : reading.get(id, options)),
});

function readsOf(
  own: Try & { readonly asker: Asker | undefined },
  collection: Collection,
  part: PartOf,
  bearers: readonly Principal[],
): Reads {
  const { head, locks, seen, session } = own;
  const saw = (id: string, version: number) => seen.saw(part, id, version);
  return {
    // It does not count as reading a record, so a change of one needs its version (rule 14).
    ...findingIn({
      ...own,
      ...{ from: collection.name, bearers, now: head.now, workspaceId: session.workspaceId },
      saw,
      inSession: (work) => work(session),
    }),
    async get(id, { lock = false, ...asked } = {}) {
      if (lock) {
        await locks([{ collection, id }]);
      }
      const record = await getWith({ ...own, now: head.now, saw }, { collection, bearers, id }, asked);
      seen.read(part, id);
      seen.saw(part, id, record.version);
      return record;
    },
    history: (id, options) => own.historyOf(own, { collection, bearers, id, now: head.now }, options),
  };
}

function changesOf(
  own: Try & { readonly onRepeated: () => void },
  collection: Collection,
  part: PartOf,
  bearers: readonly Principal[],
): Changes {
  const { during, history, written } = own;
  return {
    update: (id, values, given = {}) => changed(own, { collection, part, bearers, id }, values, given),
    delete: (id, given = {}) => deleted(own, { collection, part, bearers, id }, given),
    add: async () => notYet("add"),
    create: (values) =>
      during(async () => {
        const creation = { ...own, part: part.name, asked: part.asked, bearers, collection, put: own.putOf(part) };
        const created = await create(creation, values);
        if ("repeated" in created) {
          own.onRepeated();
          return created.repeated;
        }
        const { record } = created;
        written.set(record.id, { kind: "create", record });
        history.add(entryOf(record, part.place));
        return { id: record.id, version: 1 };
      }),
  };
}

const changed = (own: Try, about: About, values: RecordValues, seen: Seen) =>
  own.during(() =>
    own.inTurn(about.id, async () => {
      const version = await update(own, about, values, seen);
      own.givenTo.add(byReaders(about.id, about.bearers));
      const current = own.known.afterChange(about);
      if (current !== undefined) {
        const { kind = "update" } = own.written.get(about.id) ?? {};
        own.written.set(about.id, { kind, record: recordOf(about.collection, current) });
      }
      return { version };
    }),
  );

function deleted(own: Try, about: Omit<About, "move">, seen: Seen): Promise<void> {
  const { during, alone, remove, known, written } = own;
  return during(() =>
    alone(async () => {
      const { gone, unlinked } = await remove(own, about, seen);
      own.givenTo.add(byReaders(about.id, about.bearers));
      for (const record of gone) {
        known.forget(record);
        written.set(record.id, { kind: "delete", record });
      }
      await readAgain(own, unlinked);
    }),
  );
}

function restored(own: Try, about: Omit<About, "move">): Promise<{ readonly version: number }> {
  return own.during(() =>
    own.alone(async () => {
      const { version, back, linked } = await own.restore(own, about);
      for (const record of back) {
        own.known.forget(record);
        own.written.set(record.id, { kind: "restore", record });
      }
      await readAgain(own, linked);
      return { version };
    }),
  );
}

/** They were changed by a statement for many. */
async function readAgain({ known, written }: Try, changed: Removed["unlinked"]): Promise<void> {
  for (const one of changed) {
    known.forget(one);
    const before = written.get(one.id);
    const current = before && (await known.read(one));
    if (before !== undefined && current !== undefined) {
      written.set(one.id, { ...before, record: recordOf(one.collection, current) });
    }
  }
}

function turns(): Pick<Try, "inTurn" | "alone"> {
  const last = new Map<string, Promise<unknown>>();
  let lastAlone: Promise<unknown> = Promise.resolve();
  return {
    inTurn(id, work) {
      const own = Promise.all([lastAlone, last.get(id)]).then(work);
      last.set(
        id,
        own.catch(() => {}),
      );
      return own;
    },
    alone(work) {
      const own = Promise.all([lastAlone, ...last.values()]).then(work);
      lastAlone = own.catch(() => {});
      return own;
    },
  };
}

const entryOf = ({ collection, id, filled }: NewRecord, part: number): RecordChange => ({
  ...{ collection, id, kind: "create", version: 1, part },
  fields: filled.map(({ field, value }) =>
    pointsToSeveral(field)
      ? { field, old: [], now: value as Json, links: true }
      : { field, old: null, now: value as Json },
  ),
});

function changeFor(
  access: Options["access"],
  readers: readonly Principal[],
  { kind, record }: WrittenRecord,
  wasLoaded: boolean,
): Change[] {
  const { owner, id } = record.collection;
  const change = { collection: { owner, id }, id: record.id, kind, version: Number(record.system["version"]) };
  if (kind === "delete" && wasLoaded && restrictedOf(access, readers, record) === "not known") {
    return [change];
  }
  const readable = readableOf(access, readers, record);
  if (readable === undefined) {
    return [];
  }
  const values: RecordValues = Object.fromEntries(
    readable.flatMap(({ name, field, value }) => {
      // Whoever wants the links asks for the record: some of them may be hidden.
      if (pointsToSeveral(field)) {
        return [];
      }
      const state = field.type === "state" ? field.states.find((one) => one.id === value)?.name : undefined;
      // As in a list: nobody asks yet whether the target may be read.
      return [[name, state ?? (field.type === "relation" && value !== null ? { unavailable: true } : value)]];
    }),
  );
  return [{ ...change, [kind === "delete" ? "before" : "after"]: values }];
}
