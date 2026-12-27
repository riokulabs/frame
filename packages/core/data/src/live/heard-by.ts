// Which changes a listener may hear of (RFC 68 rules 20 to 22). Nothing is remembered about them: they are asked for with the
// rights of this moment, in the way of `find`.
import type { FoundRecord } from "@unpublished/contracts";
import type { SavedChange, Session } from "@unpublished/database";
import { type Field, nameIn } from "@unpublished/schema";
import { amongThese, type InCode } from "../find/find.ts";
import { readableIn } from "../save/save.ts";

export interface Hearing extends Omit<InCode, "asker" | "workspaceId" | "markKeys" | "saw" | "inSession"> {
  /** What the listener asked for, as in `find`. Absent: every record that they may read. */
  readonly where?: unknown;
}
/** It never has a value, and nothing says that a change was left out. */
export interface HeardChange {
  readonly id: string;
  /** The one of now, which can be higher than that of the change. */
  readonly version: number;
}

/** So many IDs stand in one statement. */
const mostAtOnce = 200;

interface Changed {
  /** Then the listener hears of it whatever they may read of it: it was not there before. */
  isNew: boolean;
  /** The owner and the ID of each field, with a dot. */
  readonly keys: Set<string>;
}

/**
 * Each record once, in no promised order. Refuses what `find` refuses, also if nothing has changed. `session` has to begin
 * after the changes were found: then a right that was lost before one of them was saved counts no more.
 */
export async function heardBy(
  session: Session,
  { where, ...hearing }: Hearing,
  changes: readonly SavedChange[],
): Promise<readonly HeardChange[]> {
  const collection = readableIn(hearing.model, hearing.from);
  const changed = changedIn(changes, session.workspaceId, `${collection.owner}.${collection.id}`);
  const names = new Map(collection.fields.map((field: Field) => [keyOf(field), nameIn(collection, field)]));
  const select = new Set([...changed.values()].flatMap(({ keys }) => namesOf(keys, names)));
  const find = amongThese(hearing, { ...(where !== undefined && { where }), select: [...select] });
  const ids = [...changed.keys()];
  const heard: HeardChange[] = [];
  for (let from = 0; from < ids.length; from += mostAtOnce) {
    const found = await find(session, ids.slice(from, from + mostAtOnce));
    heard.push(...found.filter((record) => isToTell(record, changed.get(record.id), names)));
  }
  return heard.map(({ id, version }) => ({ id, version: Number(version) }));
}

type Names = ReadonlyMap<string, string>;
/** A field that this release does not know has no name, and so counts as one that nobody may read. */
const namesOf = (keys: ReadonlySet<string>, names: Names) => [...keys].flatMap((key) => names.get(key) ?? []);

function isToTell({ restricted = [] }: FoundRecord, changed: Changed | undefined, names: Names): boolean {
  if (changed === undefined) {
    return false;
  }
  return changed.isNew || namesOf(changed.keys, names).some((name) => !restricted.includes(name));
}

/** Several changes of a record count together. */
function changedIn(changes: readonly SavedChange[], workspaceId: string, collection: string): Map<string, Changed> {
  const all = new Map<string, Changed>();
  for (const change of changes) {
    if (change.workspaceId === workspaceId && change.collection === collection) {
      const one = all.get(change.record) ?? { isNew: false, keys: new Set() };
      one.isNew ||= change.kind === "create" || change.kind === "restore";
      for (const key of change.fields) {
        one.keys.add(key);
      }
      all.set(change.record, one);
    }
  }
  return all;
}

const keyOf = ({ owner, id }: Pick<Field, "owner" | "id">) => `${owner}.${id}`;
