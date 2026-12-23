// Gives one record to code (RFC 24, `get`).
import type { Principal } from "@unpublished/access";
import { type Got, type ReadCollection, safeText } from "@unpublished/contracts";
import { type Collection, checkValue } from "@unpublished/schema";
import { DataError, notFound } from "../error.ts";
import { namesIn, pageOf, readableBy, readRows } from "../find/find.ts";
import type { Place } from "./lock.ts";
import { tableIn } from "./places.ts";

type Options = NonNullable<Parameters<ReadCollection["get"]>[1]>;

export async function get(
  { model, tables, access, session }: Omit<Place, "catalog">,
  {
    collection,
    bearers,
    id,
  }: { readonly collection: Collection; readonly bearers: readonly Principal[]; readonly id: string },
  { select }: Options,
): Promise<Got> {
  const parts = select && partsOf(collection, select);
  const rule = access.ruleOf(bearers, `${collection.name}.read`);
  // A text that is no ID would be an error of PostgreSQL. Nobody has it.
  if (rule.never || !checkValue({ type: "id" }, id).ok) {
    throw notFound();
  }
  const { wanted, rows } = await readRows(session, {
    ...{ collection, tables, table: tableIn(tables, collection), rule, ids: [id], limit: 1, offset: 0 },
    readable: readableBy({ model, access }, bearers),
    ...(parts === undefined ? {} : { select: parts }),
  });
  const [record] = pageOf(wanted, rows, 1).records;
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

const hidden = (fields: readonly string[]) =>
  new DataError("access.field_denied", "Somebody for whom this runs may not read this field.", fields);

/** Code that reads one by its name would take a missing value for an empty one. A copy and `JSON.stringify` leave it out. */
function withHidden(record: Got, fields: readonly string[]): Got {
  for (const field of fields) {
    Object.defineProperty(record, field, {
      enumerable: false,
      get() {
        throw hidden([field]);
      },
    });
  }
  return record;
}
