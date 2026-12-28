// A field that points to several records: what somebody may give for it, what the record then points to, and its rows
// (RFC 14 rules 71 to 73, RFC 67 rules 11 to 19).
import type { Principal } from "@unpublished/access";
import type { Ref } from "@unpublished/contracts";
import { DatabaseError, type Session, type Table } from "@unpublished/database";
import { type Collection, checkValue, collectionIn, type Field, pointsToSeveral } from "@unpublished/schema";
import { notFound, RaisedDataError } from "../error.ts";
import { linkTableIn } from "../find/find.ts";
import type { Filled } from "./content.ts";
import type { Place } from "./lock.ts";
import { inReach } from "./reach.ts";

/** A list takes the place of all links that somebody may see. The two parts change single ones. */
export type GivenLinks = readonly string[] | { readonly add?: readonly string[]; readonly remove?: readonly string[] };
type Outcome = { readonly value: GivenLinks } | { readonly faults: readonly [string] };

const parts = ["add", "remove"] as const;
/** For one record, with those that whoever changes it may not see. */
export const mostLinks = 1000;
/** For one request, so that nobody has any number of records looked up. */
const mostGiven = 10_000;

const fault = (message: string): Outcome => ({ faults: [message] });

/**
 * The one check for a request and for code. `given` is a list, or the entries of an object, and undefined for anything else. A
 * new record has nothing to change, so there `hasRecord` is false. The IDs come back in order, and each fault is a sentence.
 */
export function checkSeveral(
  { notEmpty }: { readonly notEmpty: boolean },
  given: readonly unknown[] | ReadonlyMap<string, unknown> | undefined,
  hasRecord: boolean,
): Outcome {
  const seen = new Set<unknown>();
  if (Array.isArray(given)) {
    if (given.length === 0 && notEmpty) {
      return fault("Expected: a list that is not empty.");
    }
    const list = checkList(given, "", seen);
    return "fault" in list ? fault(list.fault) : { value: list.ids };
  }
  if (!hasRecord) {
    return fault("Expected: a list of IDs.");
  }
  const entries = given instanceof Map ? given : new Map<string, unknown>();
  const named = parts.filter((part) => entries.has(part));
  if (named.length === 0 || named.length < entries.size) {
    return fault('Expected: a list of IDs, or an object with "add", "remove" or both.');
  }
  const value: { add?: readonly string[]; remove?: readonly string[] } = {};
  for (const part of named) {
    const list = checkList(entries.get(part), part, seen);
    if ("fault" in list) {
      return fault(list.fault);
    }
    value[part] = list.ids;
  }
  return { value };
}

/** Gives a copy, or the first fault. `seen` holds the IDs so far, also those of the other list. */
function checkList(
  list: unknown,
  part: string,
  seen: Set<unknown>,
): { readonly ids: readonly string[] } | { readonly fault: string } {
  if (!Array.isArray(list)) {
    return { fault: `Expected: ${part}: a list of IDs.` };
  }
  const ids: string[] = [];
  for (let index = 0; index < list.length; index += 1) {
    if (index === mostGiven) {
      return { fault: `Expected: ${part === "" ? "" : `${part}: `}at most ${mostGiven} IDs.` };
    }
    // Neither a gap nor a getter has a value here.
    const id: unknown = Object.getOwnPropertyDescriptor(list, index)?.value;
    const outcome = checkValue({ type: "id" }, id);
    if (!outcome.ok) {
      return { fault: `Expected: ${part}[${index}]: ${outcome.faults.join(", ")}.` };
    }
    if (seen.has(id)) {
      return { fault: `The ID at ${part}[${index}] stands twice.` };
    }
    seen.add(id);
    ids.push(String(id));
  }
  return { ids };
}

/** Whether single links are named, so that nothing is replaced that somebody has not seen. */
export const isSingle = ({ field, value }: Pick<Filled, "field" | "value">): boolean =>
  pointsToSeveral(field) && !Array.isArray(value);

/**
 * What the record points to after the change, in the order of the IDs. A list leaves the links to targets that one of the
 * readers may not see, and nothing tells them so.
 */
export async function withLinks(
  place: Omit<Place, "catalog">,
  readers: readonly Principal[],
  given: readonly Filled[],
  oldOf: (field: Field) => readonly string[],
): Promise<readonly Filled[]> {
  const all: Filled[] = [];
  for (const one of given) {
    const { field } = one;
    if (!pointsToSeveral(field)) {
      all.push(one);
      continue;
    }
    const links = one.value as GivenLinks;
    const old = oldOf(field);
    const { add = [], remove = [] } = "length" in links ? { add: links } : links;
    const gone = new Set("length" in links ? await seenBy(place, readers, field.target, old) : remove);
    const next = new Set([...old.filter((id) => !gone.has(id)), ...add]);
    all.push({ ...one, value: [...next].sort(), named: [...add, ...remove] });
  }
  return all;
}

async function seenBy(
  { session, ...place }: Omit<Place, "catalog">,
  readers: readonly Principal[],
  target: Ref,
  ids: readonly string[],
): Promise<readonly string[]> {
  const collection = collectionIn(place.model, target).name;
  const there = await inReach(
    session,
    place,
    ids.map((id) => ({ collection, id, readers })),
  );
  return ids.filter((_, index) => there.has(index));
}

/** What went and what came. Both lists have the order of the IDs. */
export function differenceOf(old: readonly string[], now: readonly string[]) {
  const [before, after] = [new Set(old), new Set(now)];
  return { gone: old.filter((id) => !after.has(id)), come: now.filter((id) => !before.has(id)) };
}

/** Comes after every other refusal. It says neither how many there are nor that some of them are hidden. */
export function checkCount(now: readonly string[], old: readonly string[] | undefined): void {
  const isNoMore = old !== undefined && now.length <= old.length;
  if (now.length > mostLinks && !isNoMore) {
    throw new RaisedDataError("data.too_many_links", `A field points to ${mostLinks} records at most.`);
  }
}

interface Holders {
  readonly collection: Collection;
  readonly field: Field;
  readonly ids: readonly string[];
}

/** All links of these records, also those that whoever asks may not see, by the ID of the record and in the order of theirs. */
export async function linksOfAll(
  { build, rows, workspaceId }: Session,
  tables: readonly Table[],
  { collection, field, ids }: Holders,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const query = build
    .selectFrom(linkTableIn(tables, { holder: collection, field }).name)
    .select(["record", "target"])
    .where("workspace_id", "=", workspaceId)
    .where("record", "in", ids);
  const all = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const { record, target } of await rows(query, { record: "id", target: "id" })) {
    all.get(String(record))?.push(String(target));
  }
  for (const links of all.values()) {
    links.sort();
  }
  return all;
}

/** How many each of these records has. One without any is not in it. */
export async function countOfLinks(
  { build, rows, workspaceId }: Session,
  tables: readonly Table[],
  { collection, field, ids }: Holders,
): Promise<ReadonlyMap<string, number>> {
  const query = build
    .selectFrom(linkTableIn(tables, { holder: collection, field }).name)
    .select(({ fn }) => ["record", fn.countAll().as("count")])
    .where("workspace_id", "=", workspaceId)
    .where("record", "in", ids)
    .groupBy("record");
  return new Map(
    (await rows(query, { record: "id", count: "integer" })).map(({ record, count }) => [String(record), Number(count)]),
  );
}

/** How many these records have together. The server stops at `most`. */
export async function countLinks(
  { build, rows, workspaceId }: Session,
  tables: readonly Table[],
  { collection, field, ids }: Holders,
  most: number,
): Promise<number> {
  const links = build
    .selectFrom(`${linkTableIn(tables, { holder: collection, field }).name} as t`)
    .select("t.record")
    .where("t.workspace_id", "=", workspaceId)
    .where("t.record", "in", ids)
    .limit(most);
  const query = build.selectFrom(links.as("links")).select(({ fn }) => fn.countAll().as("count"));
  const [row] = await rows(query, { count: "integer" });
  return Number(row?.["count"]);
}

export async function linksIn(
  session: Session,
  tables: readonly Table[],
  { collection, id }: { readonly collection: Collection; readonly id: string },
  field: Field,
): Promise<readonly string[]> {
  return (await linksOfAll(session, tables, { collection, field, ids: [id] })).get(id) ?? [];
}

/** A server takes 65,535 values in one statement, and each link has three. */
const mostRows = 20_000;

/** From each of these records those to `targets`, or without them all that it has. */
export async function removeLinks(
  { build, run, workspaceId }: Session,
  tables: readonly Table[],
  { collection, field, ids }: Holders,
  targets?: readonly string[],
): Promise<void> {
  const table = linkTableIn(tables, { holder: collection, field }).name;
  const all = build.deleteFrom(table).where("workspace_id", "=", workspaceId).where("record", "in", ids);
  if (targets === undefined) {
    await run(all);
    return;
  }
  for (let from = 0; from < targets.length; from += mostRows) {
    await run(all.where("target", "in", targets.slice(from, from + mostRows)));
  }
}

/** An error of the database stays as it is: what it means depends on who adds the links. */
export async function addLinks(
  { build, run, workspaceId }: Session,
  tables: readonly Table[],
  { collection, field }: Omit<Holders, "ids">,
  links: readonly { readonly id: string; readonly target: string }[],
): Promise<void> {
  const table = linkTableIn(tables, { holder: collection, field }).name;
  const rows = links.map(({ id, target }) => ({ workspace_id: workspaceId, record: id, target }));
  for (let from = 0; from < rows.length; from += mostRows) {
    await run(build.insertInto(table).values(rows.slice(from, from + mostRows)));
  }
}

export async function writeLinks(
  session: Session,
  tables: readonly Table[],
  { collection, id }: { readonly collection: Collection; readonly id: string },
  { field, name }: Pick<Filled, "field" | "name">,
  { gone, come }: { readonly gone: readonly string[]; readonly come: readonly string[] },
): Promise<void> {
  await removeLinks(session, tables, { collection, field, ids: [id] }, gone);
  const links = come.map((target) => ({ id, target }));
  await addLinks(session, tables, { collection, field }, links).catch((error: unknown) => {
    // It was deleted after this action had looked for it.
    throw error instanceof DatabaseError && error.code === "database.reference" ? notFound([name]) : error;
  });
}

/** A whole list says what somebody wants, so no link that this action took away before comes back later. */
export async function forgetLost(
  { build, run, workspaceId }: Session,
  deletion: string,
  { id, field }: { readonly id: string; readonly field: Field },
): Promise<void> {
  const lost = build.deleteFrom("sys_trash_link").where("workspace_id", "=", workspaceId).where("record", "=", id);
  await run(lost.where("deletion", "=", deletion).where("field", "=", `${field.owner}.${field.id}`));
}
