// Writes what an action did into the history (RFC 24 rules 33, 34 and 58). The changed values come with a later slice.
import type { Json } from "@unpublished/contracts";
import { type Session, stored } from "@unpublished/database";
import type { ChangePart, CommitHead } from "../save/save.ts";

/** How `parts` is written. Another way of writing it needs the next number (rule 59). */
const form = 1;

export async function writeCommit(session: Session, head: CommitHead, parts: readonly ChangePart[]): Promise<void> {
  const { id, now, action, cause, member = null } = head;
  const written = parts.map(({ name, by, causedBy }) => ({
    name,
    by,
    ...(causedBy === undefined ? {} : { causedBy }),
  }));
  await session.run(
    session.build.insertInto("sys_commit").values({
      ...{ workspace_id: session.workspaceId, id, at: stored("datetime", now), action, cause, member },
      ...{ parts: stored("json", written as unknown as Json), form },
    }),
  );
}
