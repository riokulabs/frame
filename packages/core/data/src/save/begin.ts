// One try of one action, inside its transaction (RFC 24 rules 26, 32, 33 and 42).
import type { Access, Principal } from "@unpublished/access";
import type { CatalogAction, Collection as Records, RecordValues } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import type { Collection, Model } from "@unpublished/schema";
import { notYet } from "../error.ts";
import { writeCommit } from "../history/history.ts";
import { create } from "./create.ts";
import { get } from "./get.ts";
import { loadNamed, locksOf } from "./lock.ts";
import { collectionIn } from "./places.ts";
import { type NewRecord, readableOf } from "./rights.ts";
import type { Change, ChangePart, CommitHead, PartAccess, Save } from "./save.ts";

interface Options {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Pick<Access, "ruleOf">;
  /** Says which records an action changes, so that they are locked first. */
  readonly catalog: readonly CatalogAction[];
}

/** Begins each try with nothing in memory. `session` has to be that of a transaction. */
export function savesOf(options: Options): (session: Session, head: CommitHead) => Save {
  const { model, tables, access } = options;
  return (session, head) => {
    const place = { ...options, session };
    const locks = locksOf(place);
    const parts: ChangePart[] = [];
    const made: NewRecord[] = [];
    let hasEnded = false;
    let running = 0;
    const recordsOf = (collection: Collection, part: string, bearers: readonly Principal[]): Records => ({
      async get(id, { lock = false, ...asked } = {}) {
        if (lock) {
          await locks([{ collection, id }]);
        }
        return get(place, { collection, bearers, id }, asked);
      },
      update: async () => notYet("update"),
      add: async () => notYet("add"),
      async create(values) {
        if (hasEnded) {
          throw new TypeError("This action has ended, and its history is written. It can change nothing more.");
        }
        running += 1;
        try {
          const record = await create({ model, access, tables, session, head, part, bearers, collection }, values);
          made.push(record);
          return { id: record.id, version: 1 };
        } finally {
          running -= 1;
        }
      },
    });
    return {
      part(part, bearers): PartAccess {
        parts.push(part);
        const data = (name: string) => recordsOf(collectionIn(model, name), part.name, bearers);
        return { data, repeated: false, move: async () => notYet("a transition") };
      },
      load: (named) => loadNamed(place, locks, head.action, named),
      changed: (readers) => made.flatMap((record) => changeFor(access, readers, record)),
      async end(events) {
        hasEnded = true;
        if (running > 0) {
          throw new TypeError(
            "A record is still being made, so the history would not have it. Write await before each call.",
          );
        }
        if (events.length > 0) {
          notYet("an event");
        }
        if (made.length > 0) {
          await writeCommit(session, head, parts);
        }
      },
    };
  };
}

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
