// Which of several records are there for those who want to read them (RFC 23 rule 12, RFC 24 rules 4 and 53).
import type { Session } from "@unpublished/database";
import { readableBy, readRows } from "../find/find.ts";
import type { Place } from "./lock.ts";
import { collectionIn, isId, tableIn } from "./places.ts";
import type { NamedRecord } from "./save.ts";

/**
 * The places of those that are hidden, deleted or unknown. Nothing says which of these it is. One statement for each
 * collection and list of readers.
 */
export async function outOfReach(
  session: Session,
  { model, tables, access }: Pick<Place, "model" | "tables" | "access">,
  named: readonly NamedRecord[],
): Promise<readonly number[]> {
  const records = named.map(({ collection, id, readers }, index) => ({
    ...{ index, id, readers, collection: collectionIn(model, collection) },
  }));
  const missing: number[] = [];
  const groups = Map.groupBy(records, ({ collection, readers }) => JSON.stringify([collection.name, readers]));
  for (const group of groups.values()) {
    const [first] = group;
    const rule = first && access.ruleOf(first.readers, `${first.collection.name}.read`);
    // PostgreSQL refuses a text that is no ID. Nobody has it.
    const ids = [...new Set(group.map(({ id }) => id))].filter(isId);
    const there = new Set<unknown>();
    if (first !== undefined && rule !== undefined && !rule.never && ids.length > 0) {
      const { collection } = first;
      const listed = {
        ...{ model, collection, tables, table: tableIn(tables, collection), rule, ids, select: [], sort: [] },
        offset: 0,
        readable: readableBy({ model, access }, first.readers),
      };
      const { rows } = await readRows(session, { ...listed, limit: ids.length });
      rows.forEach(({ id }) => {
        there.add(id);
      });
    }
    missing.push(...group.filter(({ id }) => !there.has(id)).map(({ index }) => index));
  }
  return missing;
}
