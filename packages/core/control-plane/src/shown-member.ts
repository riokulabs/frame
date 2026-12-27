// What a member may see of themselves: their name in this workspace, and their roles (RFC 45 rules 53 to 55).
import type { Session } from "@unpublished/database";

export interface ShownMember {
  readonly id: string;
  /** Absent: they have none. */
  readonly name?: string;
  /** Those that count now. One that the app does not have any more is left out. */
  readonly roles: readonly string[];
}

/**
 * Nothing if this user is no active member, or the workspace is not active. All of it comes from one statement, so nobody can
 * tell the two apart by the time that it took.
 */
export async function shownMember(
  { build, rows, workspaceId }: Session,
  user: string,
  known: readonly string[],
): Promise<ShownMember | undefined> {
  const query = build
    .selectFrom("sys_member as m")
    .innerJoin("sys_workspace as w", (join) =>
      join.onRef("w.workspace_id", "=", "m.workspace_id").on("w.state", "=", "active"),
    )
    .leftJoin("sys_member_role as r", (join) =>
      join.onRef("r.member_id", "=", "m.id").on("r.workspace_id", "=", workspaceId),
    )
    .select(["m.id as id", "m.name as name", "r.role as role"])
    .where("m.workspace_id", "=", workspaceId)
    .where("m.user_id", "=", user)
    .where("m.state", "=", "active");
  const found = await rows(query, { id: "id", name: "text", role: "text" });
  const [first] = found;
  if (first?.id == null) {
    return undefined;
  }
  const { id, name } = first;
  const roles = found.flatMap(({ role }) => (role !== null && known.includes(role) ? [role] : [])).sort();
  return { id, ...(name !== null && { name }), roles };
}
