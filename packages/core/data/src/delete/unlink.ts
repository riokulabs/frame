// Empties the links of records that stay to those that are deleted (RFC 25 rules 18 and 19).
import type { Field } from "@unpublished/schema";
import { type About, type Changing, setLinks } from "../save/save.ts";
import type { Unlinked } from "./reach.ts";
import type { WholeRecord } from "./trash.ts";

/** `records` has each of them as it stands in its table. Its state may lock it: only the link goes. */
export async function unlink(
  { session, tables, head, history, seen }: Changing,
  part: About["part"],
  unlinked: readonly Unlinked[],
  records: ReadonlyMap<string, WholeRecord>,
): Promise<void> {
  const lost: Record<string, unknown>[] = [];
  const groups = new Map<string, { readonly isSameStep: boolean; readonly all: Unlinked[] }>();
  for (const one of unlinked) {
    const { collection, id, links } = one;
    const record = records.get(id);
    if (record === undefined) {
      throw new TypeError("A record that is locked was not there when it lost its link.");
    }
    // The changes of one part are one step, as in every other change.
    const isSameStep = history.lastPart(id) === part.place;
    const version = isSameStep ? record.version : record.version + 1;
    const { updatedAt, updatedBy } = record.system;
    seen.changed(id, record.version, version);
    history.add({
      ...{ collection, id, kind: "update", version, part: part.place },
      fields: links.map(({ field, target }) => ({ field, old: target, now: null })),
      updated: { updatedAt: String(updatedAt), updatedBy },
    });
    for (const { field, target } of links) {
      const place = { workspace_id: session.workspaceId, deletion: head.id, target, record: id };
      lost.push({ ...place, field: `${field.owner}.${field.id}`, version });
    }
    const key = JSON.stringify([collection.name, isSameStep, fieldsOf(one).map(({ name }) => name)]);
    const group = groups.get(key) ?? { isSameStep, all: [] };
    group.all.push(one);
    groups.set(key, group);
  }
  for (const { isSameStep, all } of groups.values()) {
    const [first] = all;
    if (first !== undefined) {
      await setLinks(session, tables, {
        ...{
          collection: first.collection,
          ids: all.map(({ id }) => id),
          values: fieldsOf(first).map((field) => ({ field, value: null })),
        },
        isSameStep,
        updated: { updatedAt: head.now, updatedBy: head.member ?? null },
      });
    }
  }
  if (lost.length > 0) {
    await session.run(session.build.insertInto("sys_trash_link").values(lost));
  }
}

const fieldsOf = ({ links }: Unlinked): readonly Field[] =>
  links.map(({ field }) => field).toSorted((a, b) => Number(a.name > b.name) - Number(a.name < b.name));
