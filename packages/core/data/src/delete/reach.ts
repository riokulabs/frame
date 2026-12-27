// Finds what a deletion takes along, what keeps it back, and what only loses its link (RFC 25 rules 1 to 5).
import { type Collection, type Field, type Model, pointsToSeveral } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import { columnsOf, linkTableIn } from "../find/find.ts";
import { type Changing, countLinks, mostRecords, tableIn } from "../save/save.ts";

type Relation = Extract<Field, { readonly type: "relation"; readonly onDelete: string }>;
interface RelationFrom {
  readonly from: Collection;
  readonly field: Relation;
}

/** A record that is deleted. */
export interface Taken {
  readonly collection: Collection;
  readonly id: string;
  /** The record that took it along. Absent for the one that somebody deletes. */
  readonly alongWith?: string;
}
/** A record that stays, and does not point to these any more. */
export interface Unlinked {
  readonly collection: Collection;
  readonly id: string;
  readonly links: readonly { readonly field: Field; readonly target: string }[];
}
export interface Reached {
  readonly taken: readonly Taken[];
  readonly unlinked: readonly Unlinked[];
}

interface Pointing {
  readonly collection: Collection;
  readonly field: Relation;
  readonly id: string;
  readonly target: string;
}
/** Those of what is deleted and those of what stays together, so that all of them can come back within one action. */
const mostLinksGone = 25_000;
/** One text for both limits, so it does not say how many links there are, or whose. */
const tooMany = () =>
  new RaisedDataError(
    "data.too_many_records",
    `One action changes ${mostRecords} records at most, and one deletion takes ${mostLinksGone.toLocaleString("en-US")} links away at most.`,
  );

type Place = Pick<Changing, "model" | "tables" | "session" | "locks">;

/** The record itself is locked. In each round, what points to those of the last one is locked too. */
export async function reachedFrom(place: Place, root: Taken): Promise<Reached> {
  const taken = new Map([[root.id, root]]);
  const found: Pointing[] = [];
  for (let round: readonly Taken[] = [root]; round.length > 0; ) {
    found.push(...(await pointingTo(place, round, [...taken.keys(), ...changedIn(found)])));
    round = nextOf(found, taken);
    for (const one of round) {
      taken.set(one.id, one);
    }
  }
  const unlinked = unlinkedIn(found, taken);
  await checkLinks(place, [...taken.values()], unlinked);
  const [held] = found
    .filter(({ field, id }) => field.onDelete === "restrict" && !taken.has(id))
    .map(({ collection }) => collection.name)
    .sort();
  if (held !== undefined) {
    throw new RaisedDataError("data.in_use", `A record of ${held} points to this one.`);
  }
  return { taken: [...taken.values()], unlinked };
}

/** Those that are deleted or lose a link. One that only keeps the deletion back stays as it is. */
const changedIn = (found: readonly Pointing[]) =>
  found.filter(({ field }) => field.onDelete !== "restrict").map(({ id }) => id);

/** A record that takes no other along can always be deleted, whatever it has. */
async function checkLinks(
  { session, tables }: Place,
  taken: readonly Taken[],
  unlinked: readonly Unlinked[],
): Promise<void> {
  if (taken.length === 1) {
    return;
  }
  let count = unlinked.reduce((sum, { links }) => sum + links.length, 0);
  for (const [collection, records] of Map.groupBy(taken, (one) => one.collection)) {
    const ids = records.map(({ id }) => id);
    for (const field of collection.fields.filter(pointsToSeveral)) {
      count += await countLinks(session, tables, { collection, field, ids }, mostLinksGone + 1);
    }
  }
  if (count > mostLinksGone) {
    throw tooMany();
  }
}

/**
 * A record can be moved away or added between the look and the lock. So it looks once more after each lock, with statements
 * that begin after it, until there is nothing new. `known` has those that are counted already.
 */
async function pointingTo(
  place: Place,
  round: readonly Taken[],
  known: readonly string[],
): Promise<readonly Pointing[]> {
  for (;;) {
    const found = await lookFor(place, round);
    const changed = found.filter(({ field }) => field.onDelete !== "restrict");
    if (new Set([...known, ...changedIn(changed)]).size > mostRecords) {
      throw tooMany();
    }
    if ((await place.locks(changed)).length === 0) {
      return found;
    }
  }
}

async function lookFor(place: Place, round: readonly Taken[]): Promise<readonly Pointing[]> {
  const { model, tables, session } = place;
  const found: Pointing[] = [];
  for (const [collection, records] of Map.groupBy(round, (one) => one.collection)) {
    for (const { from, field } of relationsTo(model, collection)) {
      const { table, record, target: to } = placeOf(tables, from, field);
      const query = session.build
        .selectFrom(table)
        .select([`${record} as id`, `${to} as target`])
        .where("workspace_id", "=", session.workspaceId)
        .where(
          to,
          "in",
          records.map(({ id }) => id),
        );
      // One more than can be changed is enough to know that it is too many, or that one of them stays. Through a field with
      // several links, a record can point to each of these.
      const each = (mostRecords + 1) * (pointsToSeveral(field) ? records.length : 1);
      const most = field.onDelete === "unlink" ? Math.min(each, mostLinksGone + 1) : each;
      const rows = await session.rows(query.limit(most), { id: "id", target: "id" });
      found.push(
        ...rows.map(({ id, target }) => ({ collection: from, field, id: String(id), target: String(target) })),
      );
    }
  }
  return found;
}

/** Where the links of this field stand. */
function placeOf(tables: Place["tables"], from: Collection, field: Relation) {
  if (pointsToSeveral(field)) {
    return { table: linkTableIn(tables, { holder: from, field }).name, record: "record", target: "target" };
  }
  const table = tableIn(tables, from);
  const [column] = columnsOf(table, field);
  if (column === undefined) {
    throw new TypeError("The model and the tables are not of the same app.");
  }
  return { table: table.name, record: "id", target: column.name };
}

/** With the collections that they stand in. */
export function relationsTo({ collections }: Model, { pointedAtBy }: Collection): readonly RelationFrom[] {
  return pointedAtBy.flatMap(({ collection: { owner, id }, field: ref }) => {
    const from = collections.find((one) => one.owner === owner && one.id === id);
    const field = from?.fields.find((one) => one.owner === ref.owner && one.id === ref.id);
    return from !== undefined && field?.type === "relation" && !field.global ? [{ from, field }] : [];
  });
}

/** By collection and ID. */
export const byPlace = (a: Pick<Taken, "collection" | "id">, b: Pick<Taken, "collection" | "id">) =>
  Number(a.collection.name > b.collection.name) - Number(a.collection.name < b.collection.name) ||
  Number(a.id > b.id) - Number(a.id < b.id);

/** If several could have taken one along, it is the first by collection and ID of those that were there a round before. */
function nextOf(found: readonly Pointing[], taken: ReadonlyMap<string, Taken>): readonly Taken[] {
  const next = found.filter(({ field, id }) => field.onDelete === "cascade" && !taken.has(id));
  return [...Map.groupBy(next, ({ id }) => id).values()].flatMap((all) => {
    const [first] = all;
    const [by] = all.flatMap(({ target }) => taken.get(target) ?? []).sort(byPlace);
    return first === undefined || by === undefined
      ? []
      : [{ collection: first.collection, id: first.id, alongWith: by.id }];
  });
}

/** One that is deleted by the same deletion keeps its link: it stands in the trash. */
function unlinkedIn(found: readonly Pointing[], taken: ReadonlyMap<string, Taken>): readonly Unlinked[] {
  const links = found.filter(({ field, id }) => field.onDelete === "unlink" && !taken.has(id));
  return [...Map.groupBy(links, ({ id }) => id).values()]
    .flatMap((all) => {
      const [first] = all;
      return first === undefined ? [] : [{ collection: first.collection, id: first.id, links: all }];
    })
    .sort(byPlace);
}
