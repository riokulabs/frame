// Locks the one record of an action, and looks in the same statement who asks and whether they may see it (RFC 81 rules 19 to 22).
import type { Principal } from "@unpublished/access";
import type { Plain } from "@unpublished/conditions";
import { type Engine, whereOf } from "@unpublished/database";
import type { Collection } from "@unpublished/schema";
import { checkGuess, type Guess, isSamePrincipal, rolesWith } from "../who/who.ts";
import { type OwnRow, shapeOf } from "./current.ts";
import { changedBy, type Place } from "./lock.ts";
import { isId, tableIn } from "./places.ts";
import type { LastTime } from "./save.ts";

export interface LockedRow {
  readonly collection: Collection;
  readonly id: string;
  readonly row: OwnRow;
}

/** It stands beside the columns of the record. Theirs end with a letter or a digit, as each name of a field does. */
const who = "who_";

/**
 * Nothing if it does not go this way, or if no row came: it is hidden, not there, has another version, or somebody holds it. Nobody
 * knows which, so the guess is forgotten, and whoever asks goes on as without one. Throws a `WrongGuess` if it is somebody else. Then the
 * transaction has to end, and the lock with it.
 */
export async function lockWithWho(
  place: Place & { readonly engine: Engine },
  guess: Guess,
  action: string,
  named: Parameters<LastTime["lock"]>[2],
): Promise<LockedRow | undefined> {
  const { session, tables, engine } = place;
  const { id, readers, seen, restoredAt } = named;
  const collection = place.model.collections.find(({ name }) => name === named.collection);
  const version = Number.isSafeInteger(seen?.version) ? seen?.version : undefined;
  // MariaDB waits for a record before it looks whether it fits, so whoever asks could measure that a hidden one is there.
  const canSkip = version !== undefined || (seen === undefined && engine === "postgres");
  if (collection === undefined || restoredAt !== undefined || !isId(id) || !canSkip || !isAlone(readers, guess)) {
    return undefined;
  }
  const rule = place.access.ruleOf(readers, `${collection.name}.read`);
  if (rule.never || !isAboutColumns(rule.where) || !changedBy(place.catalog, action)(collection.name)) {
    return undefined;
  }
  const table = tableIn(tables, collection);
  const fits = whereOf({ tables, collection, name: table.name }, rule.where, rule.params);
  const only = { fits, beside: rolesWith(session, guess.asker).as(who) };
  const shape = { ...shapeOf(table, collection), [who]: "json" as const };
  const found = await session.lockRow(table.name, id, shape, version, only);
  if (found === undefined) {
    guess.forget();
    return undefined;
  }
  const { [who]: roles, ...row } = found.row;
  try {
    checkGuess(guess, roles);
  } catch (error) {
    guess.forget();
    throw error;
  }
  return { collection, id, row };
}

const isAlone = ([reader, ...others]: readonly Principal[], { principal }: Guess): boolean =>
  reader !== undefined && others.length === 0 && isSamePrincipal(reader, principal);

/** Of the record itself. For related records and for folded texts, another table is asked, and that would be from before a wait. */
function isAboutColumns(plain: Plain): boolean {
  if ("and" in plain || "or" in plain) {
    return ("and" in plain ? plain.and : plain.or).every(isAboutColumns);
  }
  return "isMissing" in plain || ("field" in plain && plain.folded !== true);
}
