// Deletes one record with what belongs to it (RFC 25 rules 1 to 15 and 19).
import { decide } from "@unpublished/access";
import type { Seen } from "@unpublished/contracts";
import { type Collection, nameIn } from "@unpublished/schema";
import { notFound } from "../error.ts";
import {
  type About,
  type Changing,
  checkSeen,
  hasVersion,
  isId,
  loadedFor,
  openNames,
  type Removed,
  type Removing,
  refusalOf,
  refuseFixed,
  refuseLocked,
  restrictedIn,
  rightBy,
  tableIn,
} from "../save/save.ts";
import { checkReach, checkRestrictions } from "./delete-rights.ts";
import { orderOf } from "./order.ts";
import { reachedFrom } from "./reach.ts";
import { type Deleted, moveToTrash, type WholeRecord, wholeRecords, withAllLinks } from "./trash.ts";
import { unlink } from "./unlink.ts";

export { checkLinkBack, checkReach, checkRestrictions, mayChangeAll, namedIn } from "./delete-rights.ts";
export { orderOf } from "./order.ts";

/**
 * The refusals come in the same order as those of a change. Those that depend on other records come last: whoever may not
 * delete never learns that something points to the record.
 */
export async function remove(changing: Removing, about: Omit<About, "move">, seen: Seen): Promise<Removed> {
  const { model, access, tables, session, locks, head, history, finals } = changing;
  const { collection, part, bearers, id } = about;
  const { rule, declared } = rightBy(access, bearers, `${collection.name}.delete`, part.name);
  if (!isId(id)) {
    throw notFound();
  }
  await locks([{ collection, id }]);
  // Only now, with statements that begin after the lock.
  const restricted = await restrictedIn(changing, about);
  if (restricted === undefined) {
    throw notFound();
  }
  const table = tableIn(tables, collection);
  const loaded = await loadedFor(session, tables, { table, id, rule });
  if (loaded === undefined) {
    throw notFound();
  }
  // `restrictedIn` has asked for the right to read it.
  const question = { rule, declared, reading: "new record", after: "no change", fields: [] } as const;
  const decision = decide({ ...question, record: loaded });
  if (!decision.ok) {
    throw refusalOf(decision, []);
  }
  const record = (await wholeRecords(session, table, collection, [id])).get(id);
  if (record === undefined) {
    throw notFound();
  }
  checkReach(changing, about);
  refuseFixed(collection, record);
  // Also what any part of this action read: it decided by that, and somebody else can have changed the record since.
  const wanted = [...(hasVersion(seen) ? [seen] : []), ...changing.seen.versionsOf(id).map((version) => ({ version }))];
  for (const one of wanted) {
    await checkSeen(changing, record, one, openNames(collection, restricted));
  }
  const { taken, unlinked } = await reachedFrom(changing, { collection, id });
  const records = await recordsOf(changing, taken, unlinked);
  const deleted = taken.map((one): Deleted => {
    const whole = records.get(one.id);
    if (whole === undefined) {
      throw new TypeError("A record that is locked was not there when it was read.");
    }
    refuseLocked(one.collection, whole);
    return { ...one, values: whole.values, record: whole, version: whole.version + 1 };
  });
  await checkRestrictions(
    changing,
    bearers,
    taken.filter((one) => one.id !== id),
  );
  // Before anything is written: the code of an action can catch what this refuses.
  const order = orderOf(deleted);
  await unlink(changing, part, unlinked, records);
  await moveToTrash(session, { model, tables, id: head.id, at: head.now }, order);
  finals.changed({ collection, id, rule });
  for (const { collection: from, record: gone, version } of deleted) {
    history.add({ collection: from, id: gone.id, kind: "delete", version, part: part.place, fields: [] });
  }
  return {
    unlinked,
    gone: deleted.map(({ collection: from, id: own, version, record: { values, system } }) => ({
      ...{ collection: from, id: own, wasThere: true as const, system: { ...system, id: own, version } },
      filled: [...values].map(([field, value]) => ({ name: nameIn(from, field), field, value, isGiven: false })),
    })),
  };
}

interface Named {
  readonly collection: Collection;
  readonly id: string;
}

/** One statement for each collection, and one for each field with several links of what is deleted. */
async function recordsOf(
  { session, tables }: Changing,
  taken: readonly Named[],
  unlinked: readonly Named[],
): Promise<ReadonlyMap<string, WholeRecord>> {
  const all: [string, WholeRecord][] = [];
  const isTaken = new Set(taken.map(({ id }) => id));
  for (const [collection, records] of Map.groupBy([...taken, ...unlinked], (one) => one.collection)) {
    const ids = records.map(({ id }) => id);
    const found = await wholeRecords(session, tableIn(tables, collection), collection, ids);
    const gone = new Map([...found].filter(([id]) => isTaken.has(id)));
    all.push(...found, ...(await withAllLinks(session, tables, collection, gone)));
  }
  return new Map(all);
}
