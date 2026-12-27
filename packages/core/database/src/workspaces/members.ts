// Writes a new member of a workspace, together with their roles (RFC 35 rule 32, RFC 38 rules 1 and 4, RFC 50 rule 5).
import { fold } from "@unpublished/conditions";
import { accessForm, foldTableName, member as table } from "../tables/tables.ts";
import { DatabaseError, type Session, stored, tryAgain } from "../transaction/transaction.ts";

export interface NewMember {
  readonly id: string;
  /** Absent: a member with whom nobody signs in. */
  readonly user?: string;
  /** Checked by the caller. Absent: a member without a name. */
  readonly name?: string;
  /** Each once. */
  readonly roles: readonly string[];
  readonly now: string;
}

const folds = foldTableName(table);

/** When the user is a member already, it gives the ID of that one, and nothing changes. */
export async function writeMember(
  session: Session,
  { id, user, name, roles, now }: NewMember,
): Promise<{ readonly id: string; readonly isNew: boolean }> {
  const before = await memberIdOf(session, user);
  if (before !== undefined) {
    return { id: before, isNew: false };
  }
  await raiseAccess(session);
  if ((await memberIdOf(session, user)) !== undefined) {
    // Somebody was faster. The next try finds them, and this one has not raised the number.
    throw tryAgain();
  }
  const { build, workspaceId } = session;
  const record = build.selectFrom("sys_record").select("id").where("workspace_id", "=", workspaceId);
  if ((await session.rows(record.where("id", "=", id), { id: "id" })).length > 0) {
    // The two would have one history. The next try has another ID.
    throw tryAgain();
  }
  const [own, at] = [{ workspace_id: workspaceId }, stored("datetime", now)];
  const member = {
    ...{ ...own, id, user_id: user ?? null, kind: "person", state: "active", version: 1, edit_version: 1 },
    ...{ created_at: at, created_by: null, updated_at: at, updated_by: null },
    name: name?.normalize("NFC") ?? null,
  };
  await session.run(build.insertInto(table).values(member));
  // Also without a name, because a record always has its row there (RFC 28 rule 14).
  await session.run(build.insertInto(folds).values({ ...own, id, name: name === undefined ? null : fold(name) }));
  if (roles.length > 0) {
    const rows = roles.map((role) => ({ ...own, member_id: id, role, given_by: null, given_at: at }));
    await session.run(build.insertInto("sys_member_role").values(rows));
  }
  return { id, isNew: true };
}

async function memberIdOf(session: Session, user: string | undefined): Promise<string | undefined> {
  if (user === undefined) {
    return undefined;
  }
  const members = session.build.selectFrom(table).select("id");
  const query = members.where("workspace_id", "=", session.workspaceId).where("user_id", "=", user);
  const [found] = await session.rows(query, { id: "id" });
  return found?.id ?? undefined;
}

/** Holds the lock of the workspace to the end, so its changes of roles run one after another (RFC 38 rule 4). */
export async function raiseAccess(session: Session): Promise<void> {
  const { build, workspaceId } = session;
  const raise = build
    .updateTable("sys_access")
    .set(({ eb }) => ({ version: eb("version", "+", 1) }))
    .where("workspace_id", "=", workspaceId);
  if ((await session.run(raise)) > 0) {
    return;
  }
  const first = build.insertInto("sys_access").values({ workspace_id: workspaceId, version: 1, form: accessForm });
  await session.run(first).catch((error: unknown) => {
    // Another one was the first at the same moment. Then its row is there for the next try.
    throw error instanceof DatabaseError && error.code === "database.unique" ? tryAgain() : error;
  });
}
