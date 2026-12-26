// Whether the secret that began a request still counts, for what this request left to be done later.
import { type Session, stored } from "@unpublished/database";

/**
 * Neither the token nor this secret has ended, and nobody stopped the token. The clock is that of the database. Unlike a
 * request, which is finished if its token ends meanwhile, a job can wait for a year.
 */
export async function secretCounts(session: Session, token: string, secret: string): Promise<boolean> {
  const { build, workspaceId } = session;
  const now = stored("datetime", await session.now());
  const query = build
    .selectFrom("sys_token_secret as s")
    .innerJoin("sys_token as t", (join) =>
      join.onRef("t.workspace_id", "=", "s.workspace_id").onRef("t.id", "=", "s.token_id"),
    )
    .select("s.id as id")
    .where("s.workspace_id", "=", workspaceId)
    .where("s.id", "=", secret)
    .where("t.id", "=", token)
    .where("t.stopped_at", "is", null)
    .where("t.ends_at", ">", now)
    .where((one) => one.or([one("s.ends_at", "is", null), one("s.ends_at", ">", now)]));
  return (await session.rows(query, { id: "id" })).length === 1;
}
