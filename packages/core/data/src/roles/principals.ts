// Who asks, with the roles that they have now (RFC 38 rules 3 and 5 to 8, RFC 39 rule 11).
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
  if (asker.kind === "member") {
    return ofMember(session, asker.member);
  }
  if (asker.kind !== "token") {
    return []; // Agents and services get theirs with their own designs.
  }
  // Without it, nobody would ask whether the token was stopped.
  if (typeof asker.token !== "string") {
    throw new TypeError('An asker of the kind "token" has no ID of a token.');
  }
  return ofMember(session, asker.member, asker.token);
}

/**
 * One statement for all tables, so no change can come between them. With `token`, nobody may have stopped that one. Its
 * end does not count here, so a request that began before it is finished.
 */
async function ofMember(session: Session, member: string, token?: string): Promise<readonly Principal[]> {
  const ofAll = session.build
    .selectFrom("sys_member as m")
    .leftJoin("sys_member_role as r", (join) =>
      join.onRef("r.member_id", "=", "m.id").on("r.workspace_id", "=", session.workspaceId),
    )
    .select("r.role as role")
    .where("m.workspace_id", "=", session.workspaceId)
    .where("m.id", "=", member)
    .where("m.state", "=", "active")
    .orderBy("r.role");
  const query =
    token === undefined
      ? ofAll
      : ofAll.innerJoin("sys_token as t", (join) =>
          join
            .onRef("t.member_id", "=", "m.id")
            .on("t.workspace_id", "=", session.workspaceId)
            .on("t.id", "=", token)
            .on("t.stopped_at", "is", null),
        );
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
