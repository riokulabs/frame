// Writes down what records take that were there before their collection gave anything out, or while a release ran that did not
// write it down.
import type { Ref } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import type { Collection, Model, Take } from "@unpublished/schema";
import { type FillPlace, tableIn, valuesOf } from "../save/save.ts";
import { fieldsOf, type Taken, takenBy } from "./taken-by.ts";
import { takenBefore, writeTaken } from "./taken-rows.ts";

export interface TakeTask {
  readonly workspaceId: string;
  readonly collection: Ref;
  /** The ID of the entry in `takes`. */
  readonly entry: string;
  /** 1,000 at most. Also those of records that are gone, and that have a row all the same. */
  readonly ids: readonly string[];
}

/** The limits of a request do not hold for a run. */
export const statementMs = 60_000;

/** What the model says about one entry. `collection` has only this one in `takes`. */
export function entryIn(
  model: Model,
  { collection: ref, entry }: Pick<TakeTask, "collection" | "entry">,
): { readonly collection: Collection; readonly take: Take } {
  const collection = model.collections.find(({ owner, id }) => owner === ref.owner && id === ref.id);
  const take = collection?.takes?.find(({ id }) => id === entry);
  if (collection === undefined || take === undefined) {
    throw new TypeError("The entry and the model are not of the same migration.");
  }
  return { collection: { ...collection, takes: [take] }, take };
}

/**
 * In one transaction. The record itself does not change, so it keeps its version, and nothing of this is in the history. It asks
 * nobody whether the thing is free: `givenOutTwice` counts that.
 */
export async function takeAnew({ database, model, tables }: FillPlace, task: TakeTask): Promise<void> {
  const { collection } = entryIn(model, task);
  const table = tableIn(tables, collection);
  const entry = `${collection.owner}.${task.entry}`;
  const work = async (session: Session) => {
    await lockAll(session, table, task.ids);
    // Only now, with statements that begin after the locks: what somebody saved while this waited counts.
    const values = await valuesOf(session, table, task.ids, fieldsOf(collection));
    const before = await takenBefore(session, task.ids);
    const changed = task.ids.flatMap((id) => {
      const old = (before.get(id) ?? []).filter((one) => one.entry === entry);
      const filled = values.get(id);
      const now = filled === undefined ? [] : takenBy(collection, filled);
      return isSame(old, now) ? [] : [{ id, collection, old, now }];
    });
    const { build, workspaceId } = session;
    const things = [...new Set(changed.flatMap(({ now }) => now.map(({ thing }) => thing)))].toSorted();
    if (things.length > 0) {
      // Whoever gives out one of them at this moment is saved already, or sees the new row.
      await session.lock("sys_record", things);
      const raised = build.updateTable("sys_record").set(({ eb }) => ({ turn: eb("turn", "+", 1) }));
      await session.run(raised.where("workspace_id", "=", workspaceId).where("id", "in", things));
    }
    const old = changed.filter((one) => one.old.length > 0).map(({ id }) => id);
    if (old.length > 0) {
      const rows = build.deleteFrom("sys_taken").where("workspace_id", "=", workspaceId).where("entry", "=", entry);
      await session.run(rows.where("record", "in", old));
    }
    await writeTaken(session, changed);
  };
  await database.transaction(task.workspaceId, work, { statementMs });
}

/** Also those in the trash, so that nobody brings one back in between. */
async function lockAll(session: Session, table: Table, ids: readonly string[]): Promise<void> {
  const there = new Set(await session.lock(table.name, ids));
  const gone = ids.filter((id) => !there.has(id));
  await session.lock("sys_record", gone);
  // Somebody could have been faster.
  await session.lock(table.name, gone);
}

/** An entry takes one thing at most. */
function isSame([old]: readonly Taken[], [now]: readonly Taken[]): boolean {
  const textOf = (one: Taken | undefined) =>
    one && JSON.stringify([one.thing, one.countsWith, one.value, one.amount, one.startsAt, one.endsAt]);
  return textOf(old) === textOf(now);
}
