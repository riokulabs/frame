// Empties the links of records that stay to those that are deleted (RFC 25 rules 18 and 19).
import { nameIn } from "@unpublished/schema";
import type { About, Changing } from "../save/save.ts";
import { writeChange } from "../save/save.ts";
import type { Unlinked } from "./reach.ts";
import type { WholeRecord } from "./trash.ts";

/** `records` has each of them as it stands in its table. Its state may lock it: only the link goes. */
export async function unlink(
  { session, tables, head, history }: Changing,
  part: About["part"],
  unlinked: readonly Unlinked[],
  records: ReadonlyMap<string, WholeRecord>,
): Promise<void> {
  const lost: Record<string, unknown>[] = [];
  for (const { collection, id, links } of unlinked) {
    const record = records.get(id);
    if (record === undefined) {
      throw new TypeError("A record that is locked was not there when it lost its link.");
    }
    // The changes of one part are one step, as in every other change.
    const version = history.lastPart(id) === part.place ? record.version : record.version + 1;
    await writeChange(session, tables, {
      ...{ collection, id, editVersion: version },
      system: { version, updatedAt: head.now, updatedBy: head.member ?? null },
      filled: links.map(({ field }) => ({ name: nameIn(collection, field), field, value: null, isGiven: true })),
    });
    const { updatedAt, updatedBy } = record.system;
    history.add({
      ...{ collection, id, kind: "update", version, part: part.place },
      fields: links.map(({ field, target }) => ({ field, old: target, now: null })),
      updated: { updatedAt: String(updatedAt), updatedBy: typeof updatedBy === "string" ? updatedBy : null },
    });
    for (const { field, target } of links) {
      const place = { workspace_id: session.workspaceId, deletion: head.id, target, record: id };
      lost.push({ ...place, field: `${field.owner}.${field.id}`, version });
    }
  }
  if (lost.length > 0) {
    await session.run(session.build.insertInto("sys_trash_link").values(lost));
  }
}
