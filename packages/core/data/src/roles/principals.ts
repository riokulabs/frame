// Who asks, with the roles that they have now (RFC 38 rules 3 and 5 to 8).
import type { Asker, Principal } from "@unpublished/access";
import type { Session } from "@unpublished/database";

/**
 * Read anew each time. An empty list means that nothing is allowed. The name of a role that the app no longer has is in
 * it too: it gives no right.
 */
export async function principalsOf(session: Session, asker: Asker): Promise<readonly Principal[]> {
  if (asker.kind === "system") {
    return [{ kind: "system", roles: [asker.role] }];
  }
  // Tokens, agents and services get theirs with their own designs.
  return asker.kind === "member" ? ofMember(session, asker.member) : [];
}

/** One statement for both tables, so no change can come between them. */
async function ofMember(session: Session, member: string): Promise<readonly Principal[]> {
  const query = session.build
    .selectFrom("sys_member as m")
    .leftJoin("sys_member_role as r", (join) =>
      join.onRef("r.member_id", "=", "m.id").on("r.workspace_id", "=", session.workspaceId),
    )
    .select("r.role as role")
    .where("m.workspace_id", "=", session.workspaceId)
    .where("m.id", "=", member)
    .where("m.state", "=", "active")
    .orderBy("r.role");
  const rows = await session.rows(query, { role: "text" });
  // A member without a role is one row whose role is empty.
  return rows.length === 0 ? [] : [{ kind: "member", member, roles: rows.flatMap(({ role }) => role ?? []) }];
}

/** The active member that this user is in the workspace. */
export async function memberOf(session: Session, user: string): Promise<string | undefined> {
  const query = session.build
    .selectFrom("sys_member")
    .select("id")
    .where("workspace_id", "=", session.workspaceId)
    .where("user_id", "=", user)
    .where("state", "=", "active");
  const [found] = await session.rows(query, { id: "id" });
  return found?.id ?? undefined;
}
