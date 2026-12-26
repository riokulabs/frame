// Which of several records are there for those who want to read them (RFC 23 rule 12, RFC 24 rules 4 and 53).
import type { Session } from "@unpublished/database";
import { readableBy, readRows } from "../find/find.ts";
import type { Place } from "./lock.ts";
import { isId, readableIn, tableIn } from "./places.ts";
import type { NamedRecord } from "./save.ts";

type Where = Pick<Place, "model" | "tables" | "access">;

/** The places of those that are hidden, deleted or unknown. Nothing says which of these it is. */
export async function outOfReach(
  session: Session,
  place: Where,
  named: readonly NamedRecord[],
): Promise<readonly number[]> {
  const there = await inReach(session, place, named);
  return [...named.keys()].filter((index) => !there.has(index));
}

/** For one statement. A server takes 60,000 values, and the rule of a role can have some of its own. */
const mostIds = 10_000;

/** By their IDs, of those that are there. */
async function versionsOf(
  session: Session,
  listed: Omit<Parameters<typeof readRows>[1], "ids" | "limit">,
  ids: readonly string[],
): Promise<ReadonlyMap<unknown, number>> {
  const there = new Map<unknown, number>();
  for (let from = 0; from < ids.length; from += mostIds) {
    const some = ids.slice(from, from + mostIds);
    const { rows } = await readRows(session, { ...listed, ids: some, limit: some.length });
    for (const { id, version } of rows) {
      there.set(id, Number(version));
    }
  }
  return there;
}

/** The versions of the others, by their places. At least one statement for each collection and list of readers. */
export async function inReach(
  session: Session,
  { model, tables, access }: Where,
  named: readonly NamedRecord[],
): Promise<ReadonlyMap<number, number>> {
  const records = named.map(({ collection, id, readers }, index) => ({
    ...{ index, id, readers, collection: readableIn(model, collection) },
  }));
  const versions = new Map<number, number>();
  const groups = Map.groupBy(records, ({ collection, readers }) => JSON.stringify([collection.name, readers]));
  for (const group of groups.values()) {
    const [first] = group;
    const rule = first && access.ruleOf(first.readers, `${first.collection.name}.read`);
    // PostgreSQL refuses a text that is no ID. Nobody has it.
    const ids = [...new Set(group.map(({ id }) => id))].filter(isId);
    if (first !== undefined && rule !== undefined && !rule.never && ids.length > 0) {
      const { collection } = first;
      const listed = {
        ...{ model, collection, tables, table: tableIn(tables, collection), rule, select: [], sort: [] },
        offset: 0,
        readable: readableBy({ model, access }, first.readers),
      };
      const there = await versionsOf(session, listed, ids);
      for (const { index, id } of group) {
        const version = there.get(id);
        if (version !== undefined) {
          versions.set(index, version);
        }
      }
    }
  }
  return versions;
}
