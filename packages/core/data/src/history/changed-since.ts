// Which fields of a record changed after a version (RFC 24 rule 13).
import type { Session } from "@unpublished/database";

/** By owner and ID, each once. An entry that is not kept any more is missing. */
export async function changedSince(session: Session, record: string, version: number): Promise<readonly string[]> {
  const rows = await session.rows(
    session.build
      .selectFrom("sys_change")
      .select("fields")
      .where("workspace_id", "=", session.workspaceId)
      .where("record", "=", record)
      .where("version", ">", version),
    { fields: "json" },
  );
  return [...new Set(rows.flatMap(({ fields }) => Object.keys(Object(fields))))];
}
