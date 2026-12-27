// Empties the links of records that stay to those that are deleted (RFC 25 rules 18 and 19).
import { type Field, pointsToSeveral } from "@unpublished/schema";
import type { FieldChange } from "../history/history.ts";
import { type About, type Changing, removeLinks, setLinks } from "../save/save.ts";
import type { Unlinked } from "./reach.ts";
import type { WholeRecord } from "./trash.ts";

/** One statement has 60,000 values at most, and each of these links has six. */
const mostRows = 10_000;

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
      fields: changesOf(one),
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
  const updated = { updatedAt: head.now, updatedBy: head.member ?? null };
  for (const { isSameStep, all } of groups.values()) {
    await takeAway({ session, tables }, all, { isSameStep, updated });
  }
  for (let from = 0; from < lost.length; from += mostRows) {
    await session.run(session.build.insertInto("sys_trash_link").values(lost.slice(from, from + mostRows)));
  }
}

/** The same fields of each of these records of one collection. */
async function takeAway(
  { session, tables }: Pick<Changing, "session" | "tables">,
  all: readonly Unlinked[],
  step: Pick<Parameters<typeof setLinks>[2], "isSameStep" | "updated">,
): Promise<void> {
  const [first] = all;
  if (first === undefined) {
    return;
  }
  const { collection } = first;
  const ids = all.map(({ id }) => id);
  const [several, single] = partsOf(fieldsOf(first));
  await setLinks(session, tables, {
    ...{ ...step, collection, ids, keepsEdit: single.length === 0 },
    values: single.map((field) => ({ field, value: null })),
  });
  for (const field of several) {
    // Each of them loses all that it has to a deleted record.
    const targets = all.flatMap(({ links }) => links.filter((one) => one.field === field));
    const gone = [...new Set(targets.map(({ target }) => target))];
    await removeLinks(session, tables, { collection, field, ids }, gone);
  }
}

/** What the history says of it. Of a field with several links, all that went are one change. */
const changesOf = ({ links }: Unlinked): readonly FieldChange[] =>
  [...Map.groupBy(links, ({ field }) => field)].flatMap(([field, own]): FieldChange[] => {
    const targets = own.map(({ target }) => target);
    return pointsToSeveral(field)
      ? [{ field, old: targets.sort(), now: [], links: true }]
      : targets.map((old) => ({ field, old, now: null }));
  });

const partsOf = (fields: readonly Field[]) => {
  const { several = [], single = [] } = Object.groupBy(fields, (one) => (pointsToSeveral(one) ? "several" : "single"));
  return [several, single] as const;
};

/** Each once. */
const fieldsOf = ({ links }: Unlinked): readonly Field[] =>
  [...new Set(links.map(({ field }) => field))].toSorted((a, b) => Number(a.name > b.name) - Number(a.name < b.name));
