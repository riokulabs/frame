// Who asks, with the roles that they have now (RFC 38 rules 3 and 5 to 8, RFC 39 rule 11).
import type { Asker, Principal } from "@unpublished/access";
import type { Session } from "@unpublished/database";

export type MemberWithRoles = Extract<Principal, { readonly kind: "member" }>;

/**
 * Read anew each time. An empty list means that nothing is allowed. The name of a role that the app no longer has is in
 * it too: it gives no right.
 */
export async function principalsOf(session: Session, asker: Asker): Promise<readonly Principal[]> {
  return (await principalsOfEach(session, [asker]))[0] ?? [];
}

/**
 * The same for up to 200, in their order: one statement for the members, and one for those with a token. With a token,
 * nobody may have stopped that one. Its end does not count here, so a request that began before it is finished.
 */
export async function principalsOfEach(
  session: Session,
  askers: readonly Asker[],
): Promise<readonly (readonly Principal[])[]> {
  const byToken = askers.filter((one) => one.kind === "token");
  // Without it, nobody would ask whether the token was stopped.
  if (byToken.some(({ token }) => typeof token !== "string")) {
    throw new TypeError('An asker of the kind "token" has no ID of a token.');
  }
  const members = await membersWhere(
    session,
    "id",
    askers.flatMap((one) => (one.kind === "member" ? one.member : [])),
  );
  const tokens = await membersWithTokens(session, byToken);
  return askers.map((asker) => {
    if (asker.kind === "system") {
      return [{ kind: "system", roles: [asker.role] }];
    }
    const found =
      asker.kind === "member"
        ? members.get(asker.member)
        : asker.kind === "token"
          ? tokens.get(keyOf(asker))
          : undefined; // Agents and services get theirs with their own designs.
    return found === undefined ? [] : [found];
  });
}

/** The active member that this user is in the workspace, with their roles. */
export async function memberOf(session: Session, user: string): Promise<MemberWithRoles | undefined> {
  return (await membersOf(session, [user])).get(user);
}

/** The same for up to 200, by the user. */
export const membersOf = (session: Session, users: readonly string[]) => membersWhere(session, "user_id", users);

type Members = ReadonlyMap<string, MemberWithRoles>;
type ByToken = Extract<Asker, { readonly kind: "token" }>;
/** A token is that of one member. If the two do not fit, nothing is allowed. */
const keyOf = ({ token, member }: Pick<ByToken, "token" | "member">) => `${token} ${member}`;

/** One statement for all tables, so no change can come between them. */
async function membersWhere(session: Session, column: "id" | "user_id", ids: readonly string[]): Promise<Members> {
  if (ids.length === 0) {
    return new Map();
  }
  const query = activeWithRoles(session)
    .select(`m.${column} as key`)
    .where(`m.${column}`, "in", [...new Set(ids)]);
  return membersIn(await session.rows(query, { key: "id", member: "id", role: "text" }), ({ key }) => key);
}

async function membersWithTokens(session: Session, askers: readonly ByToken[]): Promise<Members> {
  if (askers.length === 0) {
    return new Map();
  }
  const query = activeWithRoles(session)
    .innerJoin("sys_token as t", (join) =>
      join
        .onRef("t.member_id", "=", "m.id")
        .on("t.workspace_id", "=", session.workspaceId)
        .on("t.stopped_at", "is", null),
    )
    .select("t.id as token")
    .where("t.id", "in", [...new Set(askers.map(({ token }) => token))]);
  return membersIn(await session.rows(query, { token: "id", member: "id", role: "text" }), ({ token, member }) =>
    keyOf({ token: String(token), member: String(member) }),
  );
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

interface Row {
  readonly member: string | null;
  readonly role: string | null;
}
/** From one row for each role. A member without any is one row whose role is empty. */
function membersIn<One extends Row>(rows: readonly One[], keyIn: (row: One) => string | null): Members {
  const members = new Map<string, MemberWithRoles>();
  for (const [key, some] of Map.groupBy(rows, keyIn)) {
    const member = some[0]?.member;
    if (key !== null && member !== null && member !== undefined) {
      members.set(key, { kind: "member", member, roles: some.flatMap(({ role }) => role ?? []) });
    }
  }
  return members;
}
