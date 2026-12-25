// One try of one action, inside its transaction (RFC 24 rules 26, 32 to 34 and 42 to 44).
import type { Access, Principal } from "@unpublished/access";
import type { CatalogAction, Json, Collection as Records, RecordValues, Seen } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import type { Collection, Model } from "@unpublished/schema";
import { DataError, notYet } from "../error.ts";
import { findingIn } from "../find/find.ts";
import { type Collected, collect, type RecordChange, writeHistory } from "../history/history.ts";
import { type About, type Updating, update } from "./apply.ts";
import { create } from "./create.ts";
import { eventsOf } from "./events.ts";
import { finalsOf } from "./finals.ts";
import { get } from "./get.ts";
import { writeJobs } from "./jobs.ts";
import { loadNamed, locksOf } from "./lock.ts";
import { openToCore } from "./of-core.ts";
import { changeableIn, collectionIn } from "./places.ts";
import { type NewRecord, readableOf } from "./rights.ts";
import type { Change, ChangePart, CommitHead, Emitted, PartAccess, Save } from "./save.ts";
import { type Move, moveOf } from "./transition.ts";
import { type PartOf, sightings } from "./versions.ts";

interface Options {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Pick<Access, "ruleOf" | "everywhere" | "wholly">;
  /** Says which records an action changes, so that they are locked first. */
  readonly catalog: readonly CatalogAction[];
}

/** What one try has done so far, in memory. */
interface Try extends Updating {
  readonly access: Options["access"];
  /** By ID. One that was changed since is not here. */
  readonly made: Map<string, NewRecord>;
  /** Everything that changes something goes through here, so that the history has all of it. */
  readonly during: <T>(work: () => Promise<T>) => Promise<T>;
}

/** Begins each try with nothing in memory. `session` has to be that of a transaction. */
export function savesOf(options: Options): (session: Session, head: CommitHead) => Save {
  const { model, access } = options;
  return (session, head) => {
    const place = { ...options, session };
    const seen = sightings();
    const { checkMany, ...history } = counting(collect());
    const finals = finalsOf(place);
    const made: Try["made"] = new Map();
    const parts: ChangePart[] = [];
    const bearersOf: (readonly Principal[])[] = [];
    /** Those of the transitions. */
    const moved: Emitted[] = [];
    const { during, end } = untilEnd();
    const late = new Set<string>();
    const locks = seen.noting(locksOf(place));
    const own: Try = { ...place, head, history, locks, seen, finals, made, during, late };
    const save: Save = {
      part(part, bearers): PartAccess {
        let repeated = false;
        const about = { name: part.name, place: parts.push(part) - 1, asked: part.asked === true };
        bearersOf.push(bearers);
        seen.began(about);
        const onRepeated = () => {
          repeated = true;
        };
        const data = (name: string) =>
          recordsOf({ ...own, onRepeated }, changeableIn(model, name, about), about, bearers);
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
        };
      },
      async load(named) {
        const since = seen.now();
        const loaded = await loadNamed(place, own.locks, head.action, named);
        const { locked, asked } = loaded;
        if (loaded.late !== undefined) {
          late.add(loaded.late);
        }
        seen.loaded(locked, since);
        asked.forEach(finals.asked);
      },
      changed: (readers) => [...made.values()].flatMap((record) => changeFor(access, readers, record)),
      async end(events, jobs = []) {
        end();
        checkMany();
        await finals.check();
        const runs = history.runs();
        const written = await eventsOf(place, { bearers: bearersOf, runs }, [...moved, ...events]);
        if (runs.length + written.length > 0) {
          await writeHistory(session, head, parts, runs, written);
        }
        await writeJobs(session, head.newId, jobs);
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

const mostRecords = 500;

/** Each record counts once. The code of an action can catch the refusal, so the end gives it again. */
function counting(history: Collected): Collected & { readonly checkMany: () => void } {
  const changed = new Set<string>();
  const checkMany = () => {
    if (changed.size > mostRecords) {
      throw new DataError("data.too_many_records", `One action changes ${mostRecords} records at most.`);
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

function recordsOf(
  own: Try & { readonly onRepeated: () => void },
  collection: Collection,
  part: PartOf,
  bearers: readonly Principal[],
): Records {
  const { during, head, history, locks, made, seen, session } = own;
  return {
    // It does not count as reading a record, so a change of one needs its version (rule 14).
    ...findingIn({ ...own, from: collection.name, bearers, now: head.now, inSession: (work) => work(session) }),
    async get(id, { lock = false, ...asked } = {}) {
      if (lock) {
        await locks([{ collection, id }]);
      }
      const record = await get(own, { collection, bearers, id }, asked);
      seen.read(part, id);
      return record;
    },
    update: (id, values, given = {}) => changed(own, { collection, part, bearers, id }, values, given),
    add: async () => notYet("add"),
    create: (values) =>
      during(async () => {
        const created = await create({ ...own, part: part.name, asked: part.asked, bearers, collection }, values);
        if ("repeated" in created) {
          own.onRepeated();
          return created.repeated;
        }
        const { record } = created;
        made.set(record.id, record);
        history.add(entryOf(record, part.place));
        return { id: record.id, version: 1 };
      }),
  };
}

const changed = (own: Try, about: About, values: RecordValues, seen: Seen) =>
  own.during(async () => {
    const version = await update(own, about, values, seen);
    // Whoever asks for it with `get` has the answer for what it is now.
    own.made.delete(about.id);
    return { version };
  });

const entryOf = ({ collection, id, filled }: NewRecord, part: number): RecordChange => ({
  ...{ collection, id, kind: "create", version: 1, part },
  fields: filled.map(({ field, value }) => ({ field, old: null, now: value as Json })),
});

function changeFor(access: Options["access"], readers: readonly Principal[], record: NewRecord): Change[] {
  const readable = readableOf(access, readers, record);
  if (readable === undefined) {
    return [];
  }
  const { owner, id } = record.collection;
  const after: RecordValues = Object.fromEntries(
    readable.map(({ name, field, value }) => {
      const state = field.type === "state" ? field.states.find((one) => one.id === value)?.name : undefined;
      // As in a list: nobody asks yet whether the target may be read.
      return [name, state ?? (field.type === "relation" && value !== null ? { unavailable: true } : value)];
    }),
  );
  return [{ collection: { owner, id }, id: record.id, kind: "create", version: 1, after }];
}
