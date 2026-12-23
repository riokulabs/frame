// One try of one action, inside its transaction (RFC 24 rules 26, 32, 33 and 42).
import type { Access, Principal } from "@unpublished/access";
import type { Collection as Records, RecordValues } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import type { Collection, Model } from "@unpublished/schema";
import { writeCommit } from "../history/history.ts";
import { create } from "./create.ts";
import { notYet } from "./error.ts";
import { type NewRecord, readableOf } from "./rights.ts";
import type { Change, ChangePart, CommitHead, PartAccess, Save } from "./save.ts";

interface Options {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Pick<Access, "ruleOf">;
}

/** Begins each try with nothing in memory. `session` has to be that of a transaction. */
export function savesOf({ model, tables, access }: Options): (session: Session, head: CommitHead) => Save {
  return (session, head) => {
    const parts: ChangePart[] = [];
    const made: NewRecord[] = [];
    let hasEnded = false;
    let running = 0;
    const recordsOf = (collection: Collection, part: string, bearers: readonly Principal[]): Records => ({
      get: async () => notYet("get"),
      update: async () => notYet("update"),
      add: async () => notYet("add"),
      async create(values) {
        if (hasEnded) {
          throw new TypeError("This action has ended, and its history is written. It can change nothing more.");
        }
        running += 1;
        try {
          const record = await create({ access, tables, session, head, part, bearers, collection }, values);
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
      async load(named) {
        if (named.length > 0) {
          notYet("an action that names a record");
        }
      },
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

/** The tables of the framework are no collections, so nobody can name one of them here. */
function collectionIn({ collections, core }: Model, name: string): Collection {
  const found = collections.find((one) => one.name === name);
  if (found !== undefined) {
    return found;
  }
  if (core.some((one) => one.name === name)) {
    throw new TypeError(`Only the actions of the core change ${name}, and reading it comes later.`);
  }
  const names = collections.map((one) => one.name).join(", ");
  throw new TypeError(`There is no such collection. These are the collections: ${names}.`);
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
      return [name, state ?? value];
    }),
  );
  return [{ collection: { owner, id }, id: record.id, kind: "create", version: 1, after }];
}
