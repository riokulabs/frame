// Who asks, with the roles that they have now (RFC 38 rules 3 and 5 to 8, RFC 39 rule 11).
import type { Asker, Principal } from "@unpublished/access";
import type { Session } from "@unpublished/database";

export type MemberWithRoles = Extract<Principal, { readonly kind: "member" }>;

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
  const ofAll = activeWithRoles(session).where("m.id", "=", member);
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
  const found = memberIn(await session.rows(query, { member: "id", role: "text" }));
  return found === undefined ? [] : [found];
}

/** The active member that this user is in the workspace, with their roles. */
export async function memberOf(session: Session, user: string): Promise<MemberWithRoles | undefined> {
  const query = activeWithRoles(session).where("m.user_id", "=", user);
  return memberIn(await session.rows(query, { member: "id", role: "text" }));
}

const activeWithRoles = ({ build, workspaceId }: Session) =>
  build
    .selectFrom("sys_member as m")
    .leftJoin("sys_member_role as r", (join) =>
      join.onRef("r.member_id", "=", "m.id").on("r.workspace_id", "=", workspaceId),
    )
    .select(["m.id as member", "r.role as role"])
    .where("m.workspace_id", "=", workspaceId)
    .where("m.state", "=", "active")
    .orderBy("r.role");

/** From one row for each role. A member without any is one row whose role is empty. */
function memberIn(
  rows: readonly { readonly member: string | null; readonly role: string | null }[],
): MemberWithRoles | undefined {
  const member = rows[0]?.member ?? undefined;
  return member === undefined ? undefined : { kind: "member", member, roles: rows.flatMap(({ role }) => role ?? []) };
}
