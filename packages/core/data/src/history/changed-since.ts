// Which fields of a record changed after a version (RFC 24 rule 13).
import { type Session, stored } from "@unpublished/database";

/** By owner and ID, each once. A change from before `oldest` is not shown any more, so its fields are missing. */
export async function changedSince(
  session: Session,
  record: string,
  version: number,
  oldest: string,
): Promise<readonly string[]> {
  const rows = await session.rows(
    session.build
      .selectFrom("sys_change")
      .select("fields")
      .where("workspace_id", "=", session.workspaceId)
      .where("record", "=", record)
      .where("version", ">", version)
      .where("at", ">=", stored("datetime", oldest)),
    { fields: "json" },
  );
  return [...new Set(rows.flatMap(({ fields }) => Object.keys(Object(fields))))];
}
