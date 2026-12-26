// Gives code the history of one record, to whoever may read it (RFC 25 rules 47 to 55).
import type { Access, Principal } from "@unpublished/access";
import type { HistoryOptions, HistoryPage, Ref } from "@unpublished/contracts";
import { type Collection, collectionIn } from "@unpublished/schema";
import { DataError, notFound } from "../error.ts";
import { pageOf, readableBy, readRows } from "../find/find.ts";
import {
  keptValues,
  lookThrough,
  readerOf,
  shownEntry,
  type Target,
  targetsIn,
  visibleIn,
} from "../history/history.ts";
import type { Place } from "./lock.ts";
import { isId, tableIn } from "./places.ts";
import { inReach } from "./reach.ts";

export interface Past extends Omit<Place, "catalog" | "access"> {
  readonly access: Pick<Access, "ruleOf" | "pastOf">;
}
interface Asking {
  readonly collection: Collection;
  readonly bearers: readonly Principal[];
  readonly id: string;
  readonly now: string;
}
const mostEntries = 100;

/** A record that is hidden, deleted or unknown is not found, as for `get`. It locks nothing. */
export async function historyOf(place: Past, asking: Asking, options: HistoryOptions = {}): Promise<HistoryPage> {
  const { id, now, collection, bearers } = asking;
  const before = numberIn(options, "before", Number.MAX_SAFE_INTEGER);
  const limit = numberIn(options, "limit", mostEntries) ?? mostEntries;
  const reader = readerOf(collection, await openRecord(place, asking));
  const asked = { id, now, before, limit };
  const { page, next } = await lookThrough(place.session, asked, (entry) => visibleIn(reader, entry));
  // An append-only record has its values itself.
  const values = reader.isAppendOnly ? new Map() : await keptValues(place.session, asked, page);
  const valuesFor = (one: (typeof page)[number]) => values.get(one.entry.version);
  const isThere = await reachOf(
    place,
    bearers,
    page.flatMap((one) => targetsIn(reader, one, valuesFor(one))),
  );
  const entries = page.map((one) => shownEntry(reader, one, valuesFor(one), isThere));
  return next === undefined ? { entries, more: false } : { entries, more: true, next };
}

function numberIn(options: HistoryOptions, name: "before" | "limit", most: number): number | undefined {
  const given = options[name];
  if (given !== undefined && !(Number.isSafeInteger(given) && given >= 1 && given <= most)) {
    const upTo = name === "limit" ? ` to ${most}` : " on";
    throw new DataError("input.invalid", `${name}: expected a whole number from 1${upTo}.`, [name]);
  }
  return given;
}

/** The record with what the reader may see of its past. The names of the other fields stand under `restricted`. */
async function openRecord({ model, tables, access, session }: Past, { collection, bearers, id }: Asking) {
  const read = async (rule: ReturnType<Access["ruleOf"]>, select?: readonly []) => {
    if (rule.never) {
      return undefined;
    }
    const { wanted, rows } = await readRows(session, {
      ...{
        model,
        collection,
        tables,
        table: tableIn(tables, collection),
        rule,
        ids: [id],
        sort: [],
        limit: 1,
        offset: 0,
      },
      readable: readableBy({ model, access }, bearers),
      ...(select !== undefined && { select }),
    });
    return pageOf(wanted, rows, 1).records[0];
  };
  if (!isId(id)) {
    throw notFound();
  }
  // Whoever may read the past may read the record now. So the second question is only for a refusal.
  const record = await read(access.pastOf(bearers, collection));
  if (record !== undefined) {
    return record;
  }
  if ((await read(access.ruleOf(bearers, `${collection.name}.read`), [])) === undefined) {
    throw notFound();
  }
  throw new DataError("access.denied", "You may read this record as it is now, and not what it was before.");
}

/** Which of these records each reader may read. */
async function reachOf(place: Past, readers: readonly Principal[], targets: readonly Target[]) {
  const keyOf = ({ collection: { owner, id: of }, id }: Target) => `${owner}.${of} ${id}`;
  const each = [...new Map(targets.map((one) => [keyOf(one), one])).values()];
  const nameOf = (collection: Ref) => collectionIn(place.model, collection).name;
  const named = each.map(({ collection, id }) => ({ collection: nameOf(collection), id, readers }));
  const reached = await inReach(place.session, place, named);
  const there = new Set(each.filter((_, index) => reached.has(index)).map(keyOf));
  return (target: Target) => there.has(keyOf(target));
}
