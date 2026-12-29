// What the actions of the framework itself change: a member, through the same history as every record (RFC 38 rule 22,
// RFC 39 rule 35).
import type { Json } from "@unpublished/contracts";
import { type Session, stored } from "@unpublished/database";
import type { RecordChange } from "../history/history.ts";
import type { CommitHead, Save } from "./save.ts";

export interface OfCore {
  readonly session: Session;
  readonly head: CommitHead;
  /** Throws once the action has ended. What still runs at its end is a fault too. */
  readonly during: <T>(work: () => Promise<T>) => Promise<T>;
  /** For the part that began last. */
  readonly add: (change: Omit<RecordChange, "part">) => void;
}

/** Kept apart from `Save`, so that whoever holds one cannot reach the session. */
const all = new WeakMap<Save, OfCore>();

export function openToCore(save: Save, own: OfCore): Save {
  all.set(save, own);
  return save;
}

/** For this package alone. */
export function ofCore(save: Save): OfCore {
  const own = all.get(save);
  if (own === undefined) {
    throw new TypeError('This did not come from "begin". Pass on what it gave.');
  }
  return own;
}

export interface LockedMember {
  readonly id: string;
  readonly version: number;
}

/** Locks the member to the end of the action. Nothing if there is no such member, or if they are not active. */
export async function lockMember(
  { session }: Pick<OfCore, "session">,
  id: string,
  { also }: { readonly also?: "inactive" } = {},
): Promise<LockedMember | undefined> {
  const { build, workspaceId } = session;
  await session.lock("sys_member", [id]);
  // Only now, with a statement that begins after the lock.
  const member = build
    .selectFrom("sys_member")
    .select("version")
    .where("workspace_id", "=", workspaceId)
    .where("id", "=", id);
  const query = also === "inactive" ? member : member.where("state", "=", "active");
  const [found] = await session.rows(query, { version: "integer" }, { isByKey: true });
  return found && { id, version: Number(found.version) };
}

/** `field` is one of the core, and `removed` and `added` are what left it and what came (RFC 24 rule 39). */
export async function changeMember(
  { session, head, add }: Pick<OfCore, "session" | "add"> & { readonly head: Pick<CommitHead, "now" | "member"> },
  { id, version }: LockedMember,
  { field, removed = [], added = [] }: { readonly field: string; readonly removed?: Json[]; readonly added?: Json[] },
): Promise<void> {
  const next = version + 1;
  await session.run(
    session.build
      .updateTable("sys_member")
      .set({ version: next, updated_at: stored("datetime", head.now), updated_by: head.member ?? null })
      .where("workspace_id", "=", session.workspaceId)
      .where("id", "=", id),
  );
  add({
    ...{ collection: { owner: "core", id: "col_member", mode: "normal" }, id, kind: "update", version: next },
    fields: [{ field: { owner: "core", id: field }, old: removed, now: added }],
  });
}
