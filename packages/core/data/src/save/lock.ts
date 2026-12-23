// Locks the records that an action names before anything of them is read, and tests who may use them (RFC 24 rules 1 to 4,
// RFC 23 rules 6, 12 and 15).
import { type Access, decide, type Principal } from "@unpublished/access";
import type { CatalogAction } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import type { Collection, Model } from "@unpublished/schema";
import { DataError, notFound } from "../error.ts";
import { readableBy, readRows } from "../find/find.ts";
import { loadedFor } from "./loaded.ts";
import { collectionIn, isId, tableIn } from "./places.ts";
import type { NamedRecord, Save } from "./save.ts";

export interface Place {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Pick<Access, "ruleOf">;
  readonly catalog: readonly CatalogAction[];
  readonly session: Session;
}
/** The records of one try that are locked. */
export type Locks = (wanted: readonly { readonly collection: Collection; readonly id: string }[]) => Promise<void>;

/** By the name of the collection and then by ID, so that two actions with the same records do not block each other. */
export function locksOf({ tables, session }: Pick<Place, "tables" | "session">): Locks {
  const held = new Set<string>();
  return async (wanted) => {
    const byName = Map.groupBy(wanted, ({ collection }) => collection.name);
    for (const [name, records] of [...byName].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
      // A text that is no ID would end the transaction on PostgreSQL. Nobody has it, so there is nothing to lock.
      const ids = [...new Set(records.map(({ id }) => id))].filter((id) => isId(id) && !held.has(`${name} ${id}`));
      const [first] = records;
      if (first !== undefined && ids.length > 0) {
        await session.lock(tableIn(tables, first.collection).name, ids);
        ids.forEach((id) => {
          held.add(`${name} ${id}`);
        });
      }
    }
  };
}

type Named = Parameters<Save["load"]>[0];

export async function loadNamed(place: Place, locks: Locks, action: string, named: Named): Promise<void> {
  const records = named.map((one) => ({ ...one, collection: collectionIn(place.model, one.collection) }));
  const changes = changedBy(place.catalog, action);
  await locks(records.filter(({ collection }) => changes(collection.name)));
  // Only now, with statements that begin after the lock: what somebody saved while this waited counts.
  const groups = Map.groupBy(records, ({ collection, readers }) => JSON.stringify([collection.name, readers]));
  for (const [first, ...more] of groups.values()) {
    if (first !== undefined) {
      const ids = new Set([first, ...more].map(({ id }) => id));
      await checkReadable(place, first, [...ids]);
    }
  }
  for (const { collection, id, action: asked } of records) {
    if (asked !== undefined) {
      await checkAsked(place, { collection, id, asked });
    }
  }
}

/**
 * Whether the action, or one that it calls, changes or deletes records of a collection. A field stands behind the name of
 * its collection.
 */
function changedBy(catalog: readonly CatalogAction[], action: string): (collection: string) => boolean {
  const reached = new Set([action]);
  const changed: string[] = [];
  for (const name of reached) {
    const one = catalog.find((entry) => entry.name === name);
    if (one === undefined) {
      throw new TypeError(`The catalog has no action ${name}.`);
    }
    changed.push(...one.changes, ...one.deletes);
    one.calls.forEach((call) => {
      reached.add(call); // The loop comes to it later, and to each only once.
    });
  }
  return (collection) => changed.some((entry) => entry === collection || entry.startsWith(`${collection}.`));
}

interface Group {
  readonly collection: Collection;
  readonly readers: readonly Principal[];
}

/** Does not say which one is missing, nor why. */
async function checkReadable(place: Place, { collection, readers }: Group, ids: readonly string[]): Promise<void> {
  const { tables, access, session } = place;
  const rule = access.ruleOf(readers, `${collection.name}.read`);
  const table = tableIn(tables, collection);
  const listed = {
    ...{ collection, tables, table, rule, ids, select: [], limit: ids.length, offset: 0 },
    readable: readableBy(place, readers),
  };
  if (rule.never || (await readRows(session, listed)).rows.length < ids.length) {
    throw notFound();
  }
}

type Target = Pick<Named[number], "id"> & {
  readonly collection: Collection;
  readonly asked: NonNullable<NamedRecord["action"]>;
};

/** The conditions of the right to the action, with the rights of whoever asked, also when the action runs as a role. */
async function checkAsked({ tables, access, session }: Place, { collection, id, asked }: Target): Promise<void> {
  const rule = access.ruleOf(asked.askers, asked.name);
  const record = await loadedFor(session, tables, { table: tableIn(tables, collection), id, rule });
  if (record === undefined) {
    throw notFound();
  }
  // `checkReadable` has asked for the right to read it, perhaps of the role, so it is not asked again here.
  const decision = decide({ rule, reading: "new record", record, after: "no change", fields: [] });
  if (!decision.ok) {
    const isRestricted = decision.code === "access.restricted";
    throw new DataError(decision.code, (isRestricted && decision.message) || "You may not do this.");
  }
}
