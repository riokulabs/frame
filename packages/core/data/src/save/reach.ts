// Which of several records are there for those who want to read them (RFC 23 rule 12, RFC 24 rules 4 and 53).
import { withoutMember } from "@unpublished/access";
import type { Session } from "@unpublished/database";
import { noted, readableBy, readRows } from "../find/find.ts";
import { isAboutColumns } from "./about-columns.ts";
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

/**
 * The versions of the others, by their places. At least one statement for each collection and list of readers. Readers with
 * the same roles share one, unless a rule in it names the member.
 */
export async function inReach(
  session: Session,
  place: Where,
  named: readonly NamedRecord[],
): Promise<ReadonlyMap<number, number>> {
  const records = named.map(({ collection, id, readers }, index) => ({
    ...{ index, id, readers, collection: readableIn(place.model, collection) },
  }));
  const versions = new Map<number, number>();
  const groupsBy = (some: readonly Named[], who: (one: Named) => unknown) =>
    Map.groupBy(some, (one) => JSON.stringify([one.collection.name, who(one)])).values();
  const add = (some: readonly Named[], there: ReadonlyMap<unknown, number>) => {
    for (const { index, id } of some) {
      const version = there.get(id);
      if (version !== undefined) {
        versions.set(index, version);
      }
    }
  };
  for (const alike of groupsBy(records, ({ readers }) => withoutMember(readers))) {
    const each = [...groupsBy(alike, ({ readers }) => readers)];
    const rules = noted(place.access);
    const shared =
      each.length > 1
        ? await thereFor(session, { ...place, access: rules.access }, alike, withoutMember(alike[0]?.readers ?? []))
        : undefined;
    if (shared !== undefined && !rules.namesMember()) {
      add(alike, shared);
      continue;
    }
    for (const group of each) {
      add(group, await thereFor(session, place, group, group[0]?.readers ?? []));
    }
  }
  return versions;
}

interface Named extends Pick<NamedRecord, "id" | "readers"> {
  readonly index: number;
  readonly collection: ReturnType<typeof readableIn>;
}

/** All of them are of one collection. */
async function thereFor(
  session: Session,
  { model, tables, access }: Where,
  group: readonly Named[],
  readers: NamedRecord["readers"],
): Promise<ReadonlyMap<unknown, number>> {
  const [first] = group;
  const rule = first && access.ruleOf(readers, `${first.collection.name}.read`);
  // PostgreSQL refuses a text that is no ID. Nobody has it.
  const ids = [...new Set(group.map(({ id }) => id))].filter(isId);
  if (first === undefined || rule === undefined || rule.never || ids.length === 0) {
    return new Map();
  }
  const { collection } = first;
  const listed = {
    ...{ model, collection, tables, table: tableIn(tables, collection), rule, select: [], sort: [] },
    offset: 0,
    readable: readableBy({ model, access }, readers),
    isByKey: isAboutColumns(rule.where),
  };
  return versionsOf(session, listed, ids);
}
