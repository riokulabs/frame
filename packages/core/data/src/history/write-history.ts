// Writes what an action did into the history (RFC 24 rules 33 to 38, 40, 43 and 58).
import { randomBytes } from "node:crypto";
import type { Json } from "@unpublished/contracts";
import { type Session, stored } from "@unpublished/database";
import { atOnce, type Put } from "../held-writes.ts";
import type { ChangePart, CommitHead } from "../save/save.ts";
import { inGroups } from "../statement-size.ts";
import type { FieldChange, RecordChange } from "./collect.ts";
import { hashOfChange, type Kept } from "./hash.ts";

/** How `parts`, `events`, `fields` and `values` are written. Another way of writing them needs the next number (rule 59). */
export const form = 1;

/** Without a value: whoever hears of it reads the record, with their own rights. */
export interface WrittenEvent {
  readonly event: string;
  readonly record: string;
  /** The one that the record has at the end. */
  readonly version: number;
  /** The place of the part that emitted it. */
  readonly part: number;
}

/** What of it stands in the history. */
type WrittenHead = Pick<CommitHead, "id" | "now" | "action" | "cause" | "member">;

/** `runs` has everything that the action changed. */
export async function writeHistory(
  session: Session,
  head: WrittenHead,
  parts: readonly ChangePart[],
  runs: readonly RecordChange[],
  events: readonly WrittenEvent[] = [],
  put: Put = atOnce(session),
): Promise<void> {
  await writeCommit({ session, put }, head, parts, events);
  // A new record is in the history also when all its fields are empty, and a deleted one has none.
  const entries = runs
    .filter(({ kind, fields }) => kind !== "update" || fields.length > 0)
    .map((run) => ({ run, ...writtenAs(run) }));
  if (entries.length === 0) {
    return;
  }
  // All rows of one action have the same time, and so stand in the same month.
  const always = { workspace_id: session.workspaceId, at: stored("datetime", head.now) };
  const rows = entries.map(({ run: { collection, id, version, part, kind }, fields }) => ({
    ...{ ...always, record: id, version, commit: head.id, part, kind },
    ...{ collection: `${collection.owner}.${collection.id}`, fields: stored("json", fields) },
  }));
  const texts = entries.map(({ fields }) => fields);
  await put({ into: "sys_change", query: session.build.insertInto("sys_change").values(rows), values: texts });
  const kept = entries.flatMap(({ run, values }) => (values === undefined ? [] : [{ run, values }]));
  for (const group of inGroups(kept, ({ values }) => values)) {
    const kept = group.map(({ run: { id, version }, values }) => ({
      ...{ ...always, record: id, version, values: stored("json", values) },
    }));
    const query = session.build.insertInto("sys_change_values").values(kept);
    await put({ into: "sys_change_values", query, values: group.map(({ values }) => values) });
  }
}

async function writeCommit(
  { session, put }: { readonly session: Session; readonly put: Put },
  head: WrittenHead,
  parts: readonly ChangePart[],
  events: readonly WrittenEvent[],
): Promise<void> {
  const { id, now, action, cause, member = null } = head;
  const written = parts.map(({ name, by, causedBy }) => ({
    name,
    ...(by === undefined ? {} : { by }),
    ...(causedBy === undefined ? {} : { causedBy }),
  }));
  const query = session.build.insertInto("sys_commit").values({
    ...{ workspace_id: session.workspaceId, id, at: stored("datetime", now), action, cause, member },
    ...{ parts: stored("json", written as unknown as Json), events: stored("json", events as unknown as Json), form },
  });
  await put({ into: "sys_commit", query, values: [written, events] });
}

type Written = Record<string, Json>;

function writtenAs({ collection, kind, fields }: RecordChange): {
  readonly fields: Written;
  readonly values?: Written;
} {
  if (collection.mode === "append-only") {
    // It never changes, so it is its own proof (rule 40).
    return { fields: Object.fromEntries(fields.map((one) => [keyOf(one), null])) };
  }
  if (kind === "delete") {
    return { fields: {} }; // Its values are in the trash (RFC 25 rule 19).
  }
  const changed = fields.map((one) => ({ key: keyOf(one), whole: one.whole, ...provenAs(one) }));
  return {
    // It stays when the values are removed, and is no part of what the hash proves.
    fields: Object.fromEntries(changed.map(({ key, hash, whole }) => [key, whole ? { hash, whole } : hash])),
    values: Object.fromEntries(changed.map(({ key, value }) => [key, value])),
  };
}

/** Each field has a salt of its own, so removing one value leaves the proof of the others (rule 38). */
function provenAs(change: FieldChange): { readonly hash: string; readonly value: Json } {
  // Whole, also when it is long: nothing keeps long values in a place of their own yet (rule 49).
  const [old, now]: [Kept, Kept] = [{ value: change.old }, { value: change.now }];
  const salt = randomBytes(16).toString("hex");
  return { hash: hashOfChange(salt, old, now), value: [old, now, salt] as unknown as Json };
}

const keyOf = ({ field: { owner, id } }: FieldChange) => `${owner}.${id}`;
