// Gives the history of one record to whoever may read it, also of a deleted one (RFC 25 rules 29, 30 and 47 to 61).
import type { Access, Principal } from "@unpublished/access";
import type { HistoryOptions, Json, Ref } from "@unpublished/contracts";
import { collectionIn } from "@unpublished/schema";
import { DataError, notFound } from "../error.ts";
import { pageOf, readableBy, readRows } from "../find/find.ts";
import {
  keptValues,
  lookThrough,
  type Reader,
  readerOf,
  type StoredValues,
  shownEntry,
  type Target,
  targetsIn,
  visibleIn,
} from "../history/history.ts";
import { pastOfDeleted } from "../restore/restore.ts";
import { type AskingPast, inReach, isId, type PastPlace, type ReadPast, tableIn } from "../save/save.ts";

const mostEntries = 100;

/** One that is hidden or unknown is not found, as for `get`. It locks nothing. */
export const historyOf: ReadPast = async (place, asking, options = {}) => {
  const { id, now, bearers } = asking;
  const before = numberIn(options, "before", Number.MAX_SAFE_INTEGER);
  const limit = numberIn(options, "limit", mostEntries) ?? mostEntries;
  const { reader, whenMade } = await openRecord(place, asking);
  const asked = { id, now, before, limit };
  const { page, next } = await lookThrough(place.session, asked, (entry) => visibleIn(reader, entry));
  // An append-only record has its values itself.
  const values = reader.isAppendOnly ? new Map() : await keptValues(place.session, asked, page);
  const valuesFor = ({ entry }: (typeof page)[number]): StoredValues | undefined =>
    entry.kind === "create" && whenMade !== undefined ? whenMade : values.get(entry.version);
  const isThere = await reachOf(
    place,
    bearers,
    page.flatMap((one) => targetsIn(reader, one, valuesFor(one))),
  );
  const entries = page.map((one) => shownEntry(reader, one, valuesFor(one), isThere));
  return next === undefined ? { entries, more: false } : { entries, more: true, next };
};

function numberIn(options: HistoryOptions, name: "before" | "limit", most: number): number | undefined {
  const given = options[name];
  if (given !== undefined && !(Number.isSafeInteger(given) && given >= 1 && given <= most)) {
    const upTo = name === "limit" ? ` to ${most}` : " on";
    throw new DataError("input.invalid", `${name}: expected a whole number from 1${upTo}.`, [name]);
  }
  return given;
}

interface Opened {
  readonly reader: Reader;
  /** The values of a deleted record that nobody could change, so it had them from the beginning. */
  readonly whenMade?: StoredValues;
}

/** What the reader may see of the past of this record. */
async function openRecord(place: PastPlace, asking: AskingPast): Promise<Opened> {
  const { model, tables, access, session } = place;
  const { collection, bearers, id } = asking;
  const read = async (rule: ReturnType<Access["ruleOf"]>, select?: readonly []) => {
    if (rule.never) {
      return undefined;
    }
    const { wanted, rows } = await readRows(session, {
      ...{ model, collection, tables, table: tableIn(tables, collection), rule, ids: [id], sort: [] },
      ...{ limit: 1, offset: 0, readable: readableBy({ model, access }, bearers) },
      ...(select !== undefined && { select }),
    });
    return pageOf(wanted, rows, 1).records[0];
  };
  if (!isId(id)) {
    throw notFound();
  }
  // Whoever may read the past may read the record now. So the other questions are only for one that is deleted, or a refusal.
  const record = await read(access.pastOf(bearers, collection));
  if (record !== undefined) {
    return { reader: readerOf(collection, record) };
  }
  const isThere = (await read(access.ruleOf(bearers, `${collection.name}.read`), [])) !== undefined;
  const past = isThere ? "only as it is now" : await pastOfDeleted(place, asking);
  if (past === undefined) {
    throw notFound();
  }
  if (past === "only as it is now") {
    throw new DataError("access.denied", "You may read this record as it is now, and not what it was before.");
  }
  return openedOf(asking, past);
}

function openedOf(
  { collection }: AskingPast,
  { restricted, last }: Exclude<Awaited<ReturnType<typeof pastOfDeleted>>, string | undefined>,
): Opened {
  // It has no values of now, so what was kept of them decides.
  const reader = { ...readerOf(collection, { restricted }), isAppendOnly: false };
  if (collection.mode !== "append-only" || last === undefined) {
    return { reader };
  }
  const values = last.filled.map(
    ({ field, value }) => [`${field.owner}.${field.id}`, [{ value: null }, { value: value as Json }, ""]] as const,
  );
  return { reader, whenMade: Object.fromEntries(values) };
}

/** Which of these records each reader may read. */
async function reachOf(place: PastPlace, readers: readonly Principal[], targets: readonly Target[]) {
  const keyOf = ({ collection: { owner, id: of }, id }: Target) => `${owner}.${of} ${id}`;
  const each = [...new Map(targets.map((one) => [keyOf(one), one])).values()];
  const nameOf = (collection: Ref) => collectionIn(place.model, collection).name;
  const named = each.map(({ collection, id }) => ({ collection: nameOf(collection), id, readers }));
  const reached = await inReach(place.session, place, named);
  const there = new Set(each.filter((_, index) => reached.has(index)).map(keyOf));
  return (target: Target) => there.has(keyOf(target));
}
