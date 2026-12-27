// Reads the entries of one record (RFC 25 rules 29 and 51 to 54, RFC 63 part 1).
import { type Session, stored } from "@unpublished/database";
import { bytesInJson } from "../text-size.ts";
import type { StoredEntry, StoredValues, Visible } from "./shown-entry.ts";

const day = 24 * 60 * 60 * 1000;
/** What is shown ends on the day, also while the database still has it. No setting says another number yet. */
const [entriesMs, valuesMs] = [400 * day, 90 * day];
/** One call looks at no more, however many of them are hidden. */
const mostLooked = 1000;

export interface Asked {
  /** By owner and ID. A record and a member could once get the same ID. */
  readonly collection: string;
  readonly id: string;
  readonly now: string;
  /** A version. */
  readonly before?: number | undefined;
  readonly limit: number;
}

const ago = ({ now }: Asked, ms: number) => stored("datetime", new Date(Date.parse(now) - ms).toISOString());

/** The page, and where the next one begins. `see` gives nothing for an entry that the reader does not get. */
export async function lookThrough(
  session: Session,
  asked: Asked,
  see: (entry: StoredEntry) => Visible | undefined,
): Promise<{ readonly page: readonly Visible[]; readonly next?: number }> {
  const page: Visible[] = [];
  let [looked, last] = [0, 0];
  for await (const entry of entriesFrom(session, asked)) {
    if (looked === mostLooked) {
      return { page, next: last };
    }
    const visible = see(entry);
    if (visible !== undefined && page.length === asked.limit) {
      return { page, next: page.at(-1)?.entry.version ?? last };
    }
    page.push(...(visible === undefined ? [] : [visible]));
    looked += 1;
    last = entry.version;
  }
  return { page };
}

/** One more than a call looks at. Nearly always the first statement is enough. */
async function* entriesFrom(session: Session, asked: Asked) {
  const first = await entriesOf(session, asked, asked.limit + 1);
  yield* first;
  const last = first[asked.limit];
  if (last !== undefined) {
    yield* await entriesOf(session, { ...asked, before: last.version }, mostLooked - asked.limit);
  }
}

async function entriesOf({ build, rows, workspaceId }: Session, asked: Asked, most: number): Promise<StoredEntry[]> {
  const query = build
    .selectFrom("sys_change as e")
    .innerJoin("sys_commit as c", (join) =>
      join.onRef("c.workspace_id", "=", "e.workspace_id").onRef("c.id", "=", "e.commit").onRef("c.at", "=", "e.at"),
    )
    .select(["e.at", "e.version", "e.kind", "e.fields", "e.part", "c.cause", "c.parts", "c.form"])
    .where("e.workspace_id", "=", workspaceId)
    .where("e.record", "=", asked.id)
    .where("e.collection", "=", asked.collection)
    .where("e.at", ">=", ago(asked, entriesMs))
    // Otherwise the server looks into each of the months ahead too. The day is for a server whose clock is not ours.
    .where("e.at", "<", ago(asked, -day))
    .$if(asked.before !== undefined, (all) => all.where("e.version", "<", asked.before))
    .orderBy("e.version", "desc")
    .limit(most);
  const found = await rows(query, {
    ...{ at: "datetime", version: "integer", kind: "text", fields: "json", part: "integer" },
    ...{ cause: "text", parts: "json", form: "integer" },
  } as const);
  return found.map(({ at, version, kind, fields, part, cause, parts, form }) => ({
    ...{ at: String(at), version: Number(version), kind: kind as StoredEntry["kind"], part: Number(part) },
    ...{ keys: Object.keys(Object(fields)), cause: cause as StoredEntry["cause"], form: Number(form) },
    parts: parts as unknown as StoredEntry["parts"],
  }));
}

/** What one page may have of old and new texts, and what is read of all values at a time, in bytes. */
const mostBytes = 16_000_000;

export interface KeptValues {
  /** The entries that fit into one page with their texts, and at least the first one. */
  readonly page: readonly Visible[];
  /** By the version of each entry. One whose values are too old, or gone, is missing. */
  readonly values: ReadonlyMap<number, StoredValues>;
}

/**
 * The values of these entries, as far as their texts fit into one page. `isText` says which keys count: only those that the
 * reader sees, so the end of a page tells nothing of a hidden one. `given` are values that are there already.
 */
export async function keptValues(
  session: Session,
  asked: Asked,
  page: readonly Visible[],
  isText: (key: string) => boolean,
  given: (one: Visible) => StoredValues | undefined,
): Promise<KeptValues> {
  const sizes = await sizesOf(session, asked, page);
  const values = new Map<number, StoredValues>();
  let bytes = 0;
  for (let from = 0; from < page.length; ) {
    const part = partFrom(page, from, sizes);
    const found = await valuesOf(
      session,
      asked,
      part.filter(({ entry }) => sizes.has(entry.version)),
    );
    for (const [index, one] of part.entries()) {
      const stored = given(one) ?? found.get(one.entry.version);
      const seen = stored && Object.fromEntries(one.keys.flatMap((key) => (stored[key] ? [[key, stored[key]]] : [])));
      bytes += seen === undefined ? 0 : textBytesIn(seen, isText);
      if (bytes > mostBytes && from + index > 0) {
        return { page: page.slice(0, from + index), values };
      }
      if (seen !== undefined) {
        values.set(one.entry.version, seen);
      }
    }
    from += part.length;
  }
  return { page, values };
}

/** As many entries as fit with all that is stored of them, and one at least. */
function partFrom(page: readonly Visible[], from: number, sizes: ReadonlyMap<number, number>): readonly Visible[] {
  let bytes = 0;
  const end = page.findIndex(({ entry }, index) => {
    bytes += index < from ? 0 : (sizes.get(entry.version) ?? 0);
    return index > from && bytes > mostBytes;
  });
  return page.slice(from, end === -1 ? undefined : end);
}

const textBytesIn = (values: StoredValues, isText: (key: string) => boolean): number =>
  Object.entries(values)
    .filter(([key]) => isText(key))
    .flatMap(([, [old, now]]) => [old, now])
    .reduce((sum, kept) => sum + ("value" in kept && typeof kept.value === "string" ? bytesInJson(kept.value) : 0), 0);

/** How many bytes the values of each entry have in the database, by its version. */
async function sizesOf(session: Session, asked: Asked, page: readonly Visible[]): Promise<ReadonlyMap<number, number>> {
  const times = timesOf(page);
  if (times.size === 0) {
    return new Map();
  }
  const query = storedFor(session, asked, times).select(["version", "at", session.jsonSize("values").as("size")]);
  const found = await session.rows(query, { version: "integer", at: "datetime", size: "integer" });
  return new Map(ownOf(times, found).map(({ version, size }) => [Number(version), Number(size)]));
}

async function valuesOf(session: Session, asked: Asked, page: readonly Visible[]) {
  const times = timesOf(page);
  if (times.size === 0) {
    return new Map<number, StoredValues>();
  }
  const query = storedFor(session, asked, times).select(["version", "at", "values"]);
  const found = await session.rows(query, { version: "integer", at: "datetime", values: "json" });
  return new Map(
    ownOf(times, found).map(({ version, values }) => [Number(version), values as unknown as StoredValues]),
  );
}

/** The time of each entry of which the reader sees something, by its version. */
const timesOf = (page: readonly Visible[]): ReadonlyMap<number, string> =>
  new Map(page.flatMap(({ entry, keys }) => (keys.length > 0 ? [[entry.version, entry.at]] : [])));

const storedFor = ({ build, workspaceId }: Session, asked: Asked, times: ReadonlyMap<number, string>) =>
  build
    .selectFrom("sys_change_values")
    .where("workspace_id", "=", workspaceId)
    .where("record", "=", asked.id)
    .where("version", "in", [...times.keys()])
    .where("at", ">=", ago(asked, valuesMs))
    .where("at", "<", ago(asked, -day));

/** They stand there without their collection. Those of one entry have its time. */
const ownOf = <Row extends { readonly version: unknown; readonly at: unknown }>(
  times: ReadonlyMap<number, string>,
  found: readonly Row[],
) => found.filter(({ version, at }) => times.get(Number(version)) === String(at));
