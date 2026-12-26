// Deletes one record with what belongs to it (RFC 25 rules 1 to 9, 15 and 19). No code gets here yet, because nothing asks
// for the rights to what goes along (rules 10 to 14).
import { decide } from "@unpublished/access";
import type { Seen } from "@unpublished/contracts";
import type { Collection } from "@unpublished/schema";
import { notFound } from "../error.ts";
import {
  type About,
  type Changing,
  checkSeen,
  hasVersion,
  isId,
  loadedFor,
  openNames,
  refusalOf,
  refuseFixed,
  refuseLocked,
  restrictedIn,
  rightBy,
  tableIn,
} from "../save/save.ts";
import { orderOf } from "./order.ts";
import { reachedFrom } from "./reach.ts";
import { type Deleted, moveToTrash, type WholeRecord, wholeRecords } from "./trash.ts";
import { unlink } from "./unlink.ts";

/** Gives the version that stands in the trash. The refusals come in the same order as those of a change. */
export async function remove(changing: Changing, about: Omit<About, "move">, seen: Seen): Promise<number> {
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
  refuseFixed(collection, record);
  if (hasVersion(seen)) {
    await checkSeen(session, record, seen, openNames(collection, restricted));
  }
  const { taken, unlinked } = await reachedFrom(changing, { collection, id });
  const records = await recordsOf(changing, [...taken, ...unlinked]);
  const deleted = taken.map((one): Deleted => {
    const whole = records.get(one.id);
    if (whole === undefined) {
      throw new TypeError("A record that is locked was not there when it was read.");
    }
    refuseLocked(one.collection, whole);
    return { ...one, values: whole.values, record: whole, version: whole.version + 1 };
  });
  // Before anything is written: the code of an action can catch what this refuses.
  const order = orderOf(deleted);
  await unlink(changing, part, unlinked, records);
  await moveToTrash(session, { model, tables, id: head.id, at: head.now }, order);
  finals.changed({ collection, id, rule });
  for (const { collection: from, record: gone, version } of deleted) {
    history.add({ collection: from, id: gone.id, kind: "delete", version, part: part.place, fields: [] });
  }
  return record.version + 1;
}

/** One statement for each collection. */
async function recordsOf(
  { session, tables }: Changing,
  wanted: readonly { readonly collection: Collection; readonly id: string }[],
): Promise<ReadonlyMap<string, WholeRecord>> {
  const all: [string, WholeRecord][] = [];
  for (const [collection, records] of Map.groupBy(wanted, (one) => one.collection)) {
    const ids = records.map(({ id }) => id);
    all.push(...(await wholeRecords(session, tableIn(tables, collection), collection, ids)));
  }
  return new Map(all);
}
