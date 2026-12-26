// Says before an action begins which of the named records somebody cannot reach (RFC 24 rule 53).
import type { Database, Session } from "@unpublished/database";
import { shownInTrash } from "../restore/restore.ts";
import { isId, type NamedRecord, outOfReach, type RecordStore, type savesOf } from "../save/save.ts";

type Options = Parameters<typeof savesOf>[0];

export const missingFrom =
  (database: Database, options: Options): RecordStore["missing"] =>
  async (workspaceId, named) =>
    named.length === 0 ? [] : database.read(workspaceId, (session) => missingIn(session, options, named));

/** The same in a transaction that is there already. */
export async function missingIn(
  session: Session,
  options: Options,
  named: readonly NamedRecord[],
): Promise<readonly number[]> {
  const places = [...named.keys()];
  const isDeleted = (place: number) => named[place]?.restoredAt !== undefined;
  const live = places.filter((place) => !isDeleted(place));
  const at = (indexes: readonly number[]) => indexes.flatMap((index) => named[index] ?? []);
  const gone = await outOfReach(session, options, at(live));
  const missing = gone.flatMap((index) => live[index] ?? []);
  for (const place of places.filter(isDeleted)) {
    if (!(await isInTrash(session, options, named[place]))) {
      missing.push(place);
    }
  }
  return missing.toSorted((a, b) => a - b);
}

async function isInTrash(session: Session, options: Options, record: NamedRecord | undefined): Promise<boolean> {
  const collection = record && options.model.collections.find(({ name }) => name === record.collection);
  return (
    record?.restoredAt !== undefined &&
    collection !== undefined &&
    isId(record.id) &&
    (await shownInTrash(
      { ...options, session },
      { collection, id: record.id, now: record.restoredAt },
      record.readers,
    )) !== undefined
  );
}
