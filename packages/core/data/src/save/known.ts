// The records that a try has locked and read. Nobody else can change one of them until the end, so each is read once, and
// what a rule asks about it is answered from memory.
import type { Principal, Rule } from "@unpublished/access";
import type { Loaded } from "@unpublished/conditions";
import { type Collection, nameIn } from "@unpublished/schema";
import { type Current, currentOf, restrictedIn } from "./current.ts";
import { loadedFor } from "./loaded.ts";
import type { Place } from "./lock.ts";
import { tableIn } from "./places.ts";
import { loadedIn, type NextRecord, restrictedOf } from "./rights.ts";

interface About {
  readonly collection: Collection;
  readonly id: string;
}
export interface Known {
  /** Only for a record that is locked. Nothing if there is none with this ID. */
  read(about: About): Promise<Current | undefined>;
  /** What it is after a change that was written. */
  changed(current: Current): void;
  /** What it is by now, if this try has changed it. */
  afterChange(id: string): Current | undefined;
}

export function knownIn({ tables, session }: Pick<Place, "tables" | "session">): Known {
  const records = new Map<string, Current>();
  const changed = new Set<string>();
  return {
    async read({ collection, id }) {
      const current =
        records.get(id) ?? (await currentOf({ session }, tableIn(tables, collection), id, collection.fields));
      if (current !== undefined) {
        records.set(id, current);
      }
      return current;
    },
    changed(current) {
      records.set(current.id, current);
      changed.add(current.id);
    },
    afterChange: (id) => (changed.has(id) ? records.get(id) : undefined),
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
