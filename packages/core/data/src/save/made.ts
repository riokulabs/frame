// A new record whose ID was given can be sent twice: whether this one is there already, made by the same caller with the
// same content (RFC 24 rules 27 to 29, 31, 59 and 60).
import type { Json, RecordValues } from "@unpublished/contracts";
import { DatabaseError, type Session, stored, tryAgain } from "@unpublished/database";
import { type Collection, entriesOf, hashOf, plainForm } from "@unpublished/schema";
import type { Filled } from "./content.ts";
import type { CommitHead } from "./save.ts";

/** How the hash is made. A change of `contentHash` gets the next number, and `isSame` then has to know both (rule 59). */
const form = 1;
const keptMs = 30 * 24 * 60 * 60 * 1000;

/** What came in, in the form in which it is saved. A default that nobody gave is no part of it. */
export function contentHash(collection: Collection, id: string, given: RecordValues, filled: readonly Filled[]) {
  const sent = entriesOf(given);
  // A link that counts as not given is empty and not marked as given (rule 57).
  const isSent = ({ name, value, isGiven }: Filled) => isGiven || (value !== null && sent?.get(name) !== undefined);
  const values = filled.filter(isSent).map(({ field, value }) => [`${field.owner}.${field.id}`, value as Json]);
  return hashOf(plainForm([`${collection.owner}.${collection.id}`, id, Object.fromEntries(values)]));
}

/** Whether any record or member of the workspace has this ID, or had it: each ID has one history. */
export async function isUsed({ build, rows, workspaceId }: Session, id: string): Promise<boolean> {
  const own = (table: string) =>
    build.selectFrom(table).select("id").where("workspace_id", "=", workspaceId).where("id", "=", id);
  return (await rows(own("sys_record").unionAll(own("sys_member")), { id: "id" })).length > 0;
}

/** Whether the same caller made it with the same content, in the last 30 days. */
export async function isSame(
  { build, rows, workspaceId }: Session,
  { caller, now }: CommitHead,
  id: string,
  hash: string,
): Promise<boolean> {
  const query = build
    .selectFrom("sys_made")
    .select("record")
    .where("workspace_id", "=", workspaceId)
    .where("record", "=", id)
    .where("caller", "=", caller)
    .where("hash", "=", hash)
    .where("form", "=", form)
    .where("at", ">", stored("datetime", new Date(Date.parse(now) - keptMs).toISOString()));
  return (await rows(query, { record: "id" })).length > 0;
}

/** Why the transaction can only end, and what then has to become of it, whatever the code of an action makes of it. */
const ends = new WeakMap<Session, Error>();
export const endOf = (session: Session): Error | undefined => ends.get(session);

/** Adds a row whose key only one can have. If somebody else has it by now, or may soon, the transaction ends here. */
export async function take(session: Session, table: string, row: Readonly<Record<string, unknown>>): Promise<void> {
  const claimed = await session.claim(table, row);
  if (claimed !== "new") {
    // The next try finds the row of the other one.
    const busy = "Somebody else is saving the same. Try again.";
    const end = claimed === "there" ? tryAgain() : new DatabaseError("database.conflict", busy);
    ends.set(session, end);
    throw end;
  }
}

export async function noteMade(
  session: Session,
  { caller, now }: CommitHead,
  { collection, id }: { readonly collection: Collection; readonly id: string },
  hash: string,
): Promise<void> {
  const row = { workspace_id: session.workspaceId, record: id, collection: `${collection.owner}.${collection.id}` };
  const own = { ...row, at: stored("datetime", now), caller, hash, form };
  await session.run(session.build.insertInto("sys_made").values(own));
}
