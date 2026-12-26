// The roles that the operator gives to somebody who is a member already (RFC 38 rule 25).
import { raiseAccess, type Session, stored } from "@unpublished/database";
import { type RecordChange, writeHistory } from "../history/history.ts";
import { changeMember, lockMember } from "../save/save.ts";
import { foundIn } from "./change.ts";

export interface GivenRoles {
  /** Those that they lacked. */
  readonly given: readonly string[];
  /** All that they have now. */
  readonly held: readonly string[];
}

export interface MissingRoles {
  readonly member: string;
  /** Each once, and roles of this app: the caller has looked. */
  readonly roles: readonly string[];
  readonly now: string;
  /** The ID of the entry. */
  readonly commit: string;
}

/**
 * In a transaction that has begun. It gives those of `roles` that the member lacked, and "inactive" for one who is
 * suspended or was removed: then nothing was written. Nobody asked, so the history says nobody.
 */
export async function giveMissingRoles(
  session: Session,
  { member, roles, now, commit }: MissingRoles,
): Promise<GivenRoles | "inactive"> {
  const before = await foundIn(session, member);
  if (!before.isActive) {
    return "inactive";
  }
  if (roles.every((role) => before.roles.includes(role))) {
    return { given: [], held: before.roles };
  }
  // Every change of roles, and of who is active, waits for this. So only what is read from here on counts.
  await raiseAccess(session);
  const locked = await lockMember({ session }, member);
  if (locked === undefined) {
    return "inactive";
  }
  const { roles: held } = await foundIn(session, member);
  const missing = roles.filter((role) => !held.includes(role));
  if (missing.length === 0) {
    return { given: [], held };
  }
  const own = {
    workspace_id: session.workspaceId,
    member_id: member,
    given_by: null,
    given_at: stored("datetime", now),
  };
  await session.run(session.build.insertInto("sys_member_role").values(missing.map((role) => ({ ...own, role }))));
  const action = "core.role.give";
  const changes: RecordChange[] = [];
  const add = (change: Omit<RecordChange, "part">) => {
    changes.push({ ...change, part: 0 });
  };
  await changeMember({ session, head: { now }, add }, locked, { field: "roles", added: missing });
  await writeHistory(session, { id: commit, now, action, cause: "command" }, [{ name: action }], changes);
  return { given: missing, held: [...held, ...missing] };
}
