// Locks the records that an action names before anything of them is read, and tests who may use them (RFC 24 rules 1 to 4,
// RFC 23 rules 6, 12 and 15).
import { setTimeout as sleep } from "node:timers/promises";
import { type Access, decide } from "@unpublished/access";
import { holds } from "@unpublished/conditions";
import type { CatalogAction } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import type { AnyCollection, Model } from "@unpublished/schema";
import { notFound, RaisedDataError } from "../error.ts";
import type { Tested } from "./finals.ts";
import { type Known, loadedOf, recordOf, restrictedFor } from "./known.ts";
import { loadedFor } from "./loaded.ts";
import { isId, readableIn, tableIn } from "./places.ts";
import { outOfReach } from "./reach.ts";
import type { NextRecord } from "./rights.ts";
import type { NamedRecord, Save } from "./save.ts";

export interface Place {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Pick<Access, "ruleOf">;
  readonly catalog: readonly CatalogAction[];
  readonly session: Session;
}
/**
 * Gives the IDs of those that it has locked now. The others were locked before in this try. With `version`, one
 * that has another version or that somebody else holds is not locked and not in the answer.
 */
export type Locks = (
  wanted: readonly { readonly collection: AnyCollection; readonly id: string }[],
  version?: number,
) => Promise<readonly string[]>;

/** By the name of the collection and then by ID, so that two actions with the same records do not block each other. */
export function locksOf(place: Pick<Place, "model" | "tables" | "session">, known?: Pick<Known, "lock">): Locks {
  const { tables, session } = place;
  const held = new Set<string>();
  const lock = async (wanted: AnyCollection, ids: readonly string[], version?: number): Promise<readonly string[]> => {
    const collection = place.model.collections.find(({ name }) => name === wanted.name);
    const [id, ...others] = ids;
    if (known === undefined || collection === undefined || id === undefined || others.length > 0) {
      return session.lock(tableIn(tables, wanted).name, ids, version);
    }
    // Its row comes along, as it is after the wait. So it is not read once more.
    return (await known.lock({ collection, id }, version)) ? [id] : [];
  };
  return async (wanted, version) => {
    const locked: string[] = [];
    const byName = Map.groupBy(wanted, ({ collection }) => collection.name);
    for (const [name, records] of [...byName].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
      // A text that is no ID would end the transaction on PostgreSQL. Nobody has it, so there is nothing to lock.
      const ids = [...new Set(records.map(({ id }) => id))].filter((id) => isId(id) && !held.has(`${name} ${id}`));
      const [first] = records;
      if (first !== undefined && ids.length > 0) {
        const found = await lock(first.collection, ids, version);
        // Without a version, one that is not there counts as locked too: nobody asks for it again.
        const now = version === undefined ? ids : ids.filter((id) => found.includes(id));
        now.forEach((id) => {
          held.add(`${name} ${id}`);
        });
        locked.push(...now);
      }
    }
    return locked;
  };
}

type Named = Parameters<Save["load"]>[0];

export interface Loading {
  /** The IDs of those that are locked, because the action changes them. */
  readonly locked: readonly string[];
  /** The ID of the one that has another version than the caller has seen, or that is not there. It is not locked. */
  readonly late?: string;
  readonly asked: readonly Tested[];
}

export async function loadNamed(
  place: Place & { readonly known: Known },
  locks: Locks,
  { action, areFound }: { readonly action: string; readonly areFound: boolean },
  given: Named,
): Promise<Loading> {
  // Of a deleted one there is no row. Restoring looks at it by itself.
  const named = given.filter(({ restoredAt }) => restoredAt === undefined);
  const records = named.map((one) => ({ ...one, collection: readableIn(place.model, one.collection) }));
  const changes = changedBy(place.catalog, action);
  const changed = records.filter(({ collection }) => changes(collection.name));
  const late = await lockOrLate(place, locks, changed);
  // Only now, with statements that begin after the lock: what somebody saved while this waited counts.
  const read = await readOnce(place, changed, late);
  const isRead = ({ id, collection }: { readonly id: string; readonly collection: { readonly name: string } }) =>
    id === read?.id && collection.name === read.collection.name;
  const others = named.filter((_, index) => !isRead(records[index] as (typeof records)[number]));
  const isKnown = areFound && changed.length === 0;
  if (!isKnown && (await outOfReach(place.session, place, others)).length > 0) {
    throw notFound(); // It does not say which one, nor why.
  }
  const targets: Tested[] = [];
  for (const { collection, id, action: asked } of records) {
    if (asked !== undefined) {
      targets.push(await checkAsked(place, { collection, id, asked }, isRead({ id, collection }) ? read : undefined));
    }
  }
  const locked = changed.map(({ id }) => id).filter((id) => id !== late);
  return { locked, asked: targets, ...(late !== undefined && { late }) };
}

/**
 * The one record that the action changes, if it is only one: it is locked, so what is read here still holds when the action
 * changes it. Of many, nobody knows which of them it will change, and one statement asks for all.
 */
async function readOnce(
  place: Place & { readonly known: Known },
  changed: readonly (Omit<Named[number], "collection"> & { readonly collection: AnyCollection })[],
  late: string | undefined,
): Promise<NextRecord | undefined> {
  const [first] = changed;
  const collection = place.model.collections.find(({ name }) => name === first?.collection.name);
  if (first === undefined || collection === undefined || !isId(first.id) || first.id === late) {
    return undefined;
  }
  if (changed.some((one) => one.id !== first.id || one.collection.name !== collection.name)) {
    return undefined;
  }
  const current = await place.known.read({ collection, id: first.id });
  const record = current && recordOf(collection, current);
  for (const { readers } of changed) {
    if (record === undefined || (await restrictedFor(place, readers, record)) === undefined) {
      throw notFound(); // It does not say why.
    }
  }
  return record;
}

/** In milliseconds. After the longest wait, it is locked as without a version, and that ends as it always did. */
const [firstPause, longestPause, longestWait] = [4, 32, 2_500];

/**
 * Locks what the action changes. If that is one record and the caller says which version they have seen, nobody gets in line
 * for it: of all who wait only one can be saved, and each of the others would hold it once more, only to be refused.
 */
async function lockOrLate(
  { tables, session }: Pick<Place, "tables" | "session">,
  locks: Locks,
  changed: readonly (Omit<Named[number], "collection"> & { readonly collection: AnyCollection })[],
): Promise<string | undefined> {
  const [first, ...others] = changed;
  const version = first?.seen?.version;
  // Several are locked in the order of their IDs, all in one statement. And a caller can send anything as a version.
  if (first === undefined || others.length > 0 || !isId(first.id) || !Number.isSafeInteger(version)) {
    await locks(changed);
    return undefined;
  }
  const { name } = tableIn(tables, first.collection);
  const row = session.build.selectFrom(name).select("version").where("workspace_id", "=", session.workspaceId);
  const end = performance.now() + longestWait;
  for (let pause = firstPause; performance.now() < end; pause = Math.min(pause * 2, longestPause)) {
    if ((await locks([first], version)).length > 0) {
      return undefined;
    }
    const [now] = await session.rows(row.where("id", "=", first.id), { version: "integer" }, { isByKey: true });
    if (now?.version !== version) {
      return first.id;
    }
    await sleep(pause); // Somebody else holds it, and may still leave it as it is.
  }
  await locks(changed);
  return undefined;
}

/**
 * Whether the action, or one that it calls, changes or deletes records of a collection. A field stands behind the name of
 * its collection.
 */
export function changedBy(catalog: readonly CatalogAction[], action: string): (collection: string) => boolean {
  const reached = new Set([action]);
  const changed: string[] = [];
  for (const name of reached) {
    const one = catalog.find((entry) => entry.name === name);
    if (one === undefined) {
      throw new TypeError(`The catalog has no action ${name}.`);
    }
    changed.push(...one.changes, ...one.deletes);
    one.calls.forEach((call) => {
      reached.add(call); // The loop comes to it later, and to each only once.
    });
  }
  return (collection) => changed.some((entry) => entry === collection || entry.startsWith(`${collection}.`));
}

type Target = Pick<Named[number], "id"> & {
  readonly collection: AnyCollection;
  readonly asked: NonNullable<NamedRecord["action"]>;
};

/**
 * The conditions of the right to the action, with the rights of whoever asked, also when the action runs as a role. Gives
 * the rule with only the parts that hold: at the end, it has to be one of them (RFC 22 rule 30).
 */
async function checkAsked(
  { tables, access, session }: Place,
  { collection, id, asked }: Target,
  known: NextRecord | undefined,
): Promise<Tested> {
  const rule = access.ruleOf(asked.askers, asked.name);
  const record = known
    ? await loadedOf({ tables, session }, known, rule)
    : await loadedFor(session, tables, { table: tableIn(tables, collection), id, rule });
  if (record === undefined) {
    throw notFound();
  }
  // `outOfReach` has asked for the right to read it, perhaps of the role, so it is not asked again here.
  const decision = decide({ rule, reading: "new record", record, after: "no change", fields: [] });
  if (!decision.ok) {
    const isRestricted = decision.code === "access.restricted";
    throw new RaisedDataError(decision.code, (isRestricted && decision.message) || "You may not do this.");
  }
  const sides = rule.sides.map(({ parts }) => ({
    parts: parts.filter(({ before }) => holds(before, record, rule.params)),
  }));
  return { collection, id, rule: { ...rule, sides } };
}
