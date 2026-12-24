// Deletes one record (RFC 25 rules 7, 9, 15 and 19). Whatever points to it keeps it from being deleted. No code gets here
// yet, because nothing asks for the rights to what goes along (rules 10 to 14).
import { decide } from "@unpublished/access";
import type { Seen } from "@unpublished/contracts";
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
  restrictedIn,
  rightBy,
  tableIn,
} from "../save/save.ts";
import { moveToTrash, wholeRecord } from "./trash.ts";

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
  const record = await wholeRecord(session, table, collection, id);
  if (record === undefined) {
    throw notFound();
  }
  refuseFixed(collection, record);
  if (hasVersion(seen)) {
    await checkSeen(session, record, seen, openNames(collection, restricted));
  }
  const version = record.version + 1;
  await moveToTrash(session, { model, table, collection, record, deletion: head.id, at: head.now, version });
  finals.changed({ collection, id, rule });
  history.add({ collection, id, kind: "delete", version, part: part.place, fields: [] });
  return version;
}
