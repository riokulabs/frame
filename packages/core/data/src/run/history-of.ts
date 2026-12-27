// Gives the history of one record to whoever may read it, also of a deleted one (RFC 25 rules 29, 30 and 47 to 61).
import type { Access, Principal } from "@unpublished/access";
import type { HistoryOptions, Json, Ref } from "@unpublished/contracts";
import { collectionIn } from "@unpublished/schema";
import { notFound, RaisedDataError } from "../error.ts";
import { checkStrong, pageOf, readableBy, readRows, withIds } from "../find/find.ts";
import {
  keptValues,
  lookThrough,
  type Reader,
  readerOf,
  type StoredValues,
  shownEntry,
  type Target,
  targetsIn,
  usuallyKept,
  visibleIn,
  withinPage,
} from "../history/history.ts";
import { pastOfDeleted } from "../restore/restore.ts";
import { type AskingPast, inReach, isId, type PastPlace, type ReadPast, tableIn } from "../save/save.ts";

const mostEntries = 100;
/** In one page, of all fields with several links together. */
const mostIds = 10_000;

/** One that is hidden or unknown is not found, as for `get`. It locks nothing. */
export const historyOf: ReadPast = async (place, asking, options = {}) => {
  const { id, now, bearers, collection } = asking;
  const before = numberIn(options, "before", Number.MAX_SAFE_INTEGER);
  const limit = numberIn(options, "limit", mostEntries) ?? mostEntries;
  checkStrong(place.session, options.strong);
  const { reader, whenMade } = await openRecord(place, asking);
  const { keptFor = usuallyKept } = place;
  const asked = { id, collection: `${collection.owner}.${collection.id}`, now, before, limit, keptFor };
  const looked = await lookThrough(place.session, asked, (entry) => visibleIn(reader, entry));
  const isText = (key: string) => reader.fields.get(key)?.field?.type === "text";
  // An append-only record has its values itself.
  const { page, values } = reader.isAppendOnly
    ? { page: looked.page, values: new Map<number, StoredValues>() }
    : await keptValues(place.session, asked, looked.page, isText, ({ entry }) =>
        entry.kind === "create" ? whenMade : undefined,
      );
  const next = page.length < looked.page.length ? page.at(-1)?.entry.version : looked.next;
  const valuesFor = ({ entry }: (typeof page)[number]): StoredValues | undefined => values.get(entry.version);
  const isThere = await reachOf(
    place,
    bearers,
    page.flatMap((one) => targetsIn(reader, one, valuesFor(one))),
  );
  const entries = page.map((one) => shownEntry(reader, one, valuesFor(one), isThere));
  const given = withinPage(entries, mostIds);
  const last = given.at(-1);
  if (given.length < entries.length && last !== undefined) {
    return { entries: given, more: true, next: last.version };
  }
  return next === undefined ? { entries, more: false } : { entries, more: true, next };
};

function numberIn(options: HistoryOptions, name: "before" | "limit", most: number): number | undefined {
  const given = options[name];
  if (given !== undefined && !(Number.isSafeInteger(given) && given >= 1 && given <= most)) {
    const upTo = name === "limit" ? ` to ${most}` : " on";
    throw new RaisedDataError("input.invalid", `${name}: expected a whole number from 1${upTo}.`, [name]);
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
    const [found] = pageOf(wanted, rows, 1).records;
    // One that never changes has no values in its entries, so its links of now are those that it was made with.
    const isRead = found !== undefined && select === undefined && collection.mode === "append-only";
    return isRead
      ? withIds(session, { model, tables, access, bearers }, { collection, fields: collection.fields }, found)
      : found;
  };
  if (!isId(id)) {
    throw notFound();
  }
  // Whoever may read the past may read the record now. So the other questions are only for one that is deleted, or a refusal.
  const record = await read(access.pastOf(bearers, collection));
  if (record !== undefined) {
    return { reader: readerOf(collection, record, besidesFor(access, asking)) };
  }
  const isThere = (await read(access.ruleOf(bearers, `${collection.name}.read`), [])) !== undefined;
  const past = isThere ? "only as it is now" : await pastOfDeleted(place, asking);
  if (past === undefined) {
    throw notFound();
  }
  if (past === "only as it is now") {
    throw new RaisedDataError("access.denied", "You may read this record as it is now, and not what it was before.");
  }
  return openedOf(asking, past);
}

/** The right that shows it, for each thing that the history of a member has besides its fields. */
const rightsBesides = { "core.roles": "core.role.list", "core.tokens": "core.token.list" };

/**
 * The roles and the tokens of a member are for whoever has the right to them, and for the member themselves. That is nobody
 * who acts for them: an agent, or code with a role of its own.
 */
function besidesFor(
  access: Pick<Access, "ruleOf">,
  { collection, bearers, id }: AskingPast,
): Readonly<Record<string, boolean>> {
  if (collection.name !== "core.member") {
    return {};
  }
  const isThemselves = bearers.length > 0 && bearers.every((one) => one.kind === "member" && one.member === id);
  const mayList = (right: string) => {
    const { never, sides } = access.ruleOf(bearers, right);
    return sides.length > 0 && !never;
  };
  return Object.fromEntries(
    Object.entries(rightsBesides).map(([name, right]) => [name, !(isThemselves || mayList(right))]),
  );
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
