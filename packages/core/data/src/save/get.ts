// Gives one record to code (RFC 24, `get`).
import type { Access, Principal } from "@unpublished/access";
import { type FoundRecord, type Got, type ReadCollection, safeText } from "@unpublished/contracts";
import type { Collection } from "@unpublished/schema";
import { notFound } from "../error.ts";
import { checkStrong, hidden, listOf, namesIn, oneWith, readableBy, withHidden } from "../find/find.ts";
import type { Guess } from "../who/who.ts";
import type { Place } from "./lock.ts";
import { isId } from "./places.ts";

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
  /** The bearers have his roles of last time, and the answer says whether they are right. */
  readonly guess?: Guess | undefined;
}

/** The same as `get`, and with `include` also what the relations of the record lead to, by the rules of a list. */
export async function getWith(
  { session, ...from }: Including,
  { collection, bearers, id }: About,
  asked: Options,
): Promise<Got> {
  checkStrong(session, asked.strong);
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
  { model, tables, access, session, guess }: Omit<Place, "catalog"> & Pick<Including, "guess">,
  { collection, bearers, id }: About,
  { select }: Options,
): Promise<Got> {
  const parts = select && partsOf(collection, select);
  const rule = access.ruleOf(bearers, `${collection.name}.read`);
  // A text that is no ID would be an error of PostgreSQL. Nobody has it.
  if (rule.never || !isId(id)) {
    throw notFound();
  }
  const place = { model, tables, access, bearers, readable: readableBy({ model, access }, bearers) };
  const asked = {
    collection,
    sort: [],
    include: [],
    limit: 1,
    several: "ids",
    ...{ ...(parts && { select: parts }), ...(guess && { guess }) },
  } as const;
  const [record] = (await listOf(session, place, asked, [id])).records;
  return shownOf(record, select);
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
