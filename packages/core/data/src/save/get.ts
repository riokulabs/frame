// Gives one record to code (RFC 24, `get`).
import type { Access, Principal } from "@unpublished/access";
import { type FoundRecord, type Got, type ReadCollection, safeText } from "@unpublished/contracts";
import { type Collection, nameIn } from "@unpublished/schema";
import { notFound } from "../error.ts";
import { hidden, namesIn, oneWith, pageOf, readableBy, readRows, withHidden, withIds } from "../find/find.ts";
import type { Place } from "./lock.ts";
import { isId, tableIn } from "./places.ts";

type Options = NonNullable<Parameters<ReadCollection["get"]>[1]>;

interface About {
  readonly collection: Collection;
  readonly bearers: readonly Principal[];
  readonly id: string;
}
interface Including extends Omit<Place, "catalog"> {
  readonly access: Pick<Access, "ruleOf" | "everywhere" | "wholly">;
  readonly now: string;
  /** Hears of each record that the code gets. */
  readonly saw?: (id: string, version: number) => void;
}

/** The same as `get`, and with `include` also what the relations of the record lead to, by the rules of a list. */
export async function getWith(
  { session, ...from }: Including,
  { collection, bearers, id }: About,
  asked: Options,
): Promise<Got> {
  if (!Object.hasOwn(asked, "include")) {
    return get({ session, ...from }, { collection, bearers, id }, asked);
  }
  if (asked.select !== undefined) {
    partsOf(collection, asked.select);
  }
  if (from.access.ruleOf(bearers, `${collection.name}.read`).never || !isId(id)) {
    throw notFound();
  }
  return shownOf(await oneWith({ ...from, from: collection.name, bearers }, session, id, asked), asked.select);
}

export async function get(
  { model, tables, access, session }: Omit<Place, "catalog">,
  { collection, bearers, id }: About,
  { select }: Options,
): Promise<Got> {
  const parts = select && partsOf(collection, select);
  const rule = access.ruleOf(bearers, `${collection.name}.read`);
  // A text that is no ID would be an error of PostgreSQL. Nobody has it.
  if (rule.never || !isId(id)) {
    throw notFound();
  }
  const { wanted, rows } = await readRows(session, {
    ...{ collection, tables, table: tableIn(tables, collection), rule, limit: 1, offset: 0 },
    ...{ model, ids: [id], sort: [] },
    readable: readableBy({ model, access }, bearers),
    ...(parts === undefined ? {} : { select: parts }),
  });
  const [record] = pageOf(wanted, rows, 1).records;
  const names = select && new Set(select);
  const fields = collection.fields.filter((field) => names?.has(nameIn(collection, field)) ?? true);
  const place = { model, tables, access, bearers };
  return shownOf(record && (await withIds(session, place, { collection, fields }, record)), select);
}

/** A copy leaves out what is hidden, so each of these names gets its error anew. */
function shownOf(record: FoundRecord | undefined, select: Options["select"]): Got {
  if (record === undefined) {
    throw notFound();
  }
  const { restricted = [], ...shown } = record;
  if (select !== undefined && restricted.length > 0) {
    throw hidden(restricted);
  }
  return withHidden(shown as Got, restricted);
}

function partsOf(collection: Collection, select: readonly string[]) {
  const names = namesIn(collection);
  return select.map((name) => {
    const named = names.get(name);
    if (named === undefined) {
      throw new TypeError(
        `${collection.name} has no field ${safeText(name)}. It has: ${[...names.keys()].join(", ")}.`,
      );
    }
    return named.part;
  });
}
