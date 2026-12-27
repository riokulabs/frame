// Brings a deleted record back, with what the same deletion took along and the links that are still free.
import { decide } from "@unpublished/access";
import type { Collection } from "@unpublished/schema";
import { checkReach, checkRestrictions } from "../delete/delete.ts";
import { notFound, RaisedDataError } from "../error.ts";
import {
  type About,
  isId,
  loadedFor,
  loadedWithLinks,
  type NextRecord,
  type Restored,
  type Restoring,
  refusalOf,
  restrictedIn,
  rightBy,
  tableIn,
} from "../save/save.ts";
import {
  collectionIfHere,
  collectionOf,
  lastRecord,
  readTrashed,
  refuseUnknown,
  shownInTrash,
  treeOf,
} from "./from-trash.ts";
import { linkAgain } from "./link-again.ts";
import { completed, type KnownFields, knownFields } from "./other-release.ts";
import { checkChanged, clearTrash, fitted, writeBack } from "./write-back.ts";

export { pastOfDeleted, shownInTrash } from "./from-trash.ts";

/**
 * Whoever may not read the record hears the same as for an ID that nobody has, and whoever may not restore it learns nothing
 * more. Only then comes what this release does not know, and after that what depends on other records.
 */
export async function restore(restoring: Restoring, about: Omit<About, "move">): Promise<Restored> {
  const { access, session, tables, history, finals } = restoring;
  const { collection, part, bearers, id } = about;
  const { rule, declared } = rightBy(access, bearers, `${collection.name}.restore`, part.name);
  if (!isId(id)) {
    throw notFound();
  }
  // Two that restore the same record come one after the other, and the second one finds nothing in the trash.
  await session.lock("sys_record", [id]);
  const row = await shownInTrash(restoring, { ...about, now: restoring.head.now }, bearers);
  if (row === undefined) {
    throw notFound();
  }
  const question = { rule, declared, reading: "new record", after: "no change", fields: [] } as const;
  const known = knownIn(restoring);
  const own = known(collection);
  const last = await loadedWithLinks(restoring, bearers, lastRecord(own, row, readTrashed(own, row)), rule);
  const before = decide({ ...question, record: last });
  if (!before.ok) {
    throw refusalOf(before, []);
  }
  checkReach(restoring, about, "restore");
  const tree = await treeOf(session, row);
  // Before anything is told of what went along, also that this release cannot read it.
  const along = tree.filter((one) => one.id !== id).flatMap((one) => collectionIfHere(restoring, one) ?? []);
  checkReach(restoring, about, "restore", along);
  const records = tree.map((one) => {
    const fields = known(one.id === id ? collection : collectionOf(restoring, one));
    const values = readTrashed(fields, one);
    refuseUnknown(fields.collection, values);
    return { row: one, fields, values, record: lastRecord(fields, one, values) };
  });
  await session.lock(
    "sys_record",
    tree.map((one) => one.id),
  );
  const back = await fitted(
    restoring,
    records.map(({ row: one, fields, values, record }) => {
      const { filled, given } = completed(fields, values);
      return { row: one, record: { ...record, filled }, hidden: values.ofHidden, given };
    }),
  );
  await checkChanged(
    restoring,
    about,
    back.map((one, index) => ({ ...one, last: records[index]?.record ?? one.record })),
  );
  await writeBack(restoring, back);
  await checkRestrictions(
    restoring,
    bearers,
    back.flatMap(({ record }) => (record.id === id ? [] : [record])),
    "restore",
  );
  const linked = await linkAgain(restoring, about, row.deletion, back);
  await clearTrash(restoring, row.deletion, back);
  // With the values that it has now. A link that is gone can have changed who may see it.
  const table = tableIn(tables, collection);
  const now = (await restrictedIn(restoring, about)) && (await loadedFor(session, tables, { table, id, rule }));
  const after = now && decide({ ...question, record: now });
  if (after?.ok !== true) {
    throw after === undefined ? new RaisedDataError("access.denied", "You may not do this.") : refusalOf(after, []);
  }
  finals.changed({ collection, id, rule });
  for (const { record, emptied, lost, given } of back) {
    history.add({
      ...{ collection: record.collection, id: record.id, kind: "restore", part: part.place },
      version: versionOf(record),
      fields: [
        ...emptied.map(({ field, value }) => ({ field, old: value, now: null })),
        ...lost.map(({ field, targets }) => ({ field, old: [...targets], now: [], links: true as const })),
        ...given.map(({ field, value }) => ({ field, old: null, now: value })),
      ],
    });
  }
  linked.forEach(({ change }) => {
    history.add(change);
  });
  return {
    ...{ version: row.version + 1, back: back.map(({ record }) => record) },
    linked: linked.map(({ collection: from, change }) => ({ collection: from, id: change.id })),
  };
}

/** A tree can have many records of one collection, and the migrations say the same of each. */
function knownIn(restoring: Restoring): (collection: Collection) => KnownFields {
  const found = new Map<Collection, KnownFields>();
  return (collection) => {
    const known = found.get(collection) ?? knownFields(restoring, collection);
    found.set(collection, known);
    return known;
  };
}

const versionOf = ({ system }: NextRecord) => Number(system["version"]);
