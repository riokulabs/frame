// The records that a try has locked and read. Nobody else can change one of them until the end, so each is read once, and
// what a rule asks about it is answered from memory.
import type { Principal, Rule } from "@unpublished/access";
import type { Loaded } from "@unpublished/conditions";
import { type Collection, nameIn } from "@unpublished/schema";
import { type Current, currentFrom, currentOf, type OwnRow, restrictedIn, shapeOf } from "./current.ts";
import { loadedFor } from "./loaded.ts";
import type { Place } from "./lock.ts";
import type { LockedRow } from "./lock-with-who.ts";
import { tableIn } from "./places.ts";
import { loadedIn, type NextRecord, restrictedOf } from "./rights.ts";

interface About {
  readonly collection: Collection;
  readonly id: string;
}
export interface Known {
  /** Locks a record and keeps its row, so that reading it needs no statement of its own. Whether it is there. */
  lock(about: About, version?: number): Promise<boolean>;
  /** Only for a record that is locked. Nothing if there is none with this ID. */
  read(about: About): Promise<Current | undefined>;
  /** What it is after a change that was written. */
  changed(collection: Collection, current: Current): void;
  /** It was deleted, or changed by something else than an update. */
  forget(about: About): void;
  /** What it is by now, if this try has changed it. */
  afterChange(about: About): Current | undefined;
}

/** `given`: this transaction has locked it already, right at its beginning. */
export function knownIn({ tables, session }: Pick<Place, "tables" | "session">, given?: LockedRow): Known {
  /** With the collection: code can ask for a project with the ID of a ticket, and there is none. */
  const nameOf = ({ collection, id }: About) => `${collection.name} ${id}`;
  const records = new Map<string, Current>();
  const changed = new Set<string>();
  /** Locked, and not read yet. */
  const rows = new Map<string, OwnRow>();
  const place = { session, tables };
  return {
    async lock(about, version) {
      const { collection, id } = about;
      const table = tableIn(tables, collection);
      const found =
        given?.id === id && given.collection.name === collection.name
          ? given
          : await session.lockRow(table.name, id, shapeOf(table, collection), version);
      if (found !== undefined && !records.has(nameOf(about))) {
        rows.set(nameOf(about), found.row);
      }
      return found !== undefined;
    },
    async read(about) {
      const { collection, id } = about;
      const known = records.get(nameOf(about));
      const row = rows.get(nameOf(about));
      const current =
        known ??
        (row === undefined ? await currentOf(place, collection, id) : await currentFrom(place, collection, id, row));
      rows.delete(nameOf(about));
      if (current !== undefined) {
        records.set(nameOf(about), current);
      }
      return current;
    },
    changed(collection, current) {
      const name = nameOf({ collection, id: current.id });
      records.set(name, current);
      rows.delete(name);
      changed.add(name);
    },
    forget(about) {
      records.delete(nameOf(about));
      rows.delete(nameOf(about));
      changed.delete(nameOf(about));
    },
    afterChange: (about) => (changed.has(nameOf(about)) ? records.get(nameOf(about)) : undefined),
  };
}

export const recordOf = (collection: Collection, current: Current): NextRecord => ({
  ...{ collection, id: current.id, wasThere: true },
  system: {
    ...{ id: current.id, version: current.version, createdAt: current.createdAt, createdBy: current.createdBy },
    ...current.updated,
  },
  filled: [...current.values].map(([field, value]) => ({
    ...{ name: nameIn(collection, field), field, value, isGiven: false },
  })),
});

/** The names of the fields that one of them may not read on this record. Nothing if one may not read the record. */
export async function restrictedFor(
  place: Omit<Place, "catalog">,
  bearers: readonly Principal[],
  record: NextRecord,
): Promise<ReadonlySet<string> | undefined> {
  const known = restrictedOf(place.access, bearers, record);
  const { collection, id } = record;
  return known === "not known" ? restrictedIn(place, { collection, id, bearers }) : known;
}

/** What a rule asks about a record as it is now. */
export const loadedOf = (
  { tables, session }: Pick<Place, "tables" | "session">,
  record: NextRecord,
  rule: Rule,
): Promise<Loaded | undefined> => {
  const loaded = loadedIn(record, rule);
  const { collection, id } = record;
  return loaded === undefined
    ? loadedFor(session, tables, { table: tableIn(tables, collection), id, rule })
    : Promise.resolve(loaded);
};
