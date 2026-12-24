// The running numbers of a workspace (RFC 24 rules 30 and 31).
import type { Session } from "@unpublished/database";
import type { Collection } from "@unpublished/schema";
import type { Filled } from "./content.ts";
import { take } from "./made.ts";

/**
 * Gives each `number` the next one. Its counter stays locked until the action is saved, so a later number belongs to a
 * record that was saved later, and an action that fails gives its numbers back.
 */
export async function counted(
  session: Session,
  collection: Collection,
  filled: readonly Filled[],
): Promise<readonly Filled[]> {
  const all: Filled[] = [];
  for (const one of filled) {
    const { type, owner, id } = one.field;
    const key = `${collection.owner}.${collection.id}.${owner}.${id}`;
    all.push(type === "number" ? { ...one, value: await next(session, key) } : one);
  }
  return all;
}

async function next(session: Session, field: string): Promise<number> {
  const { build, rows, run, workspaceId } = session;
  const added = await run(
    build
      .updateTable("sys_counter")
      .set((counter) => ({ last: counter("last", "+", 1) }))
      .where("workspace_id", "=", workspaceId)
      .where("field", "=", field),
  );
  if (added === 0) {
    await take(session, "sys_counter", { workspace_id: workspaceId, field, last: 1 });
    return 1;
  }
  // Nobody else can change it now.
  const [counter] = await rows(
    build.selectFrom("sys_counter").select("last").where("workspace_id", "=", workspaceId).where("field", "=", field),
    { last: "integer" },
  );
  return Number(counter?.last);
}
