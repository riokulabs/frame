// What happened to one record (RFC 37 rules 44 to 47).
import type {
  DescribedCollection,
  EdgeAnswer,
  EdgeContext,
  EdgeRequest,
  Failure,
  HistoryEntry,
  HistoryField,
  HistoryOptions,
  HistoryPage,
} from "@unpublished/sdk";
import { partsOf } from "./address.ts";
import { aWhole, nextQuery, refusal } from "./simple-question.ts";

const known = ["limit", "before"];
type Asked =
  { readonly ok: true; readonly options: HistoryOptions } | { readonly ok: false; readonly failure: Failure };

/** Looks at no record, so the answer is the same whether there is one. */
function optionsIn(query: EdgeRequest["query"]): Asked {
  const options: Record<string, number> = {};
  const faults: { field: string; expected: string }[] = [];
  for (const [name, text] of query) {
    const value = aWhole.read(text);
    const field = name.slice(0, 100);
    if (!known.includes(name)) {
      faults.push({ field, expected: `one of these: ${known.join(", ")}` });
    } else if (Object.hasOwn(options, name)) {
      faults.push({ field, expected: "this only once" });
    } else if (typeof value !== "number") {
      faults.push({ field, expected: aWhole.expected });
    } else {
      options[name] = value;
    }
  }
  const failure = refusal(
    faults.map(({ field }) => field),
    faults,
  );
  return faults.length > 0 ? { ok: false, failure } : { ok: true, options };
}

export async function readHistory(
  ctx: EdgeContext,
  { query }: EdgeRequest,
  collection: DescribedCollection,
  id: string,
  isClosed: (collection: string) => boolean,
): Promise<EdgeAnswer> {
  const asked = optionsIn(query);
  if (!asked.ok) {
    return ctx.failed(asked.failure);
  }
  let page: HistoryPage;
  try {
    page = await ctx.history(collection.name, id, asked.options);
  } catch (error) {
    const failure = ctx.failureOf(error);
    if (failure === undefined) {
      throw error;
    }
    // A number that is too small or too large. Here, it stands in the address.
    return ctx.failed(failure.code === "input.invalid" ? { ...failure, code: "request.invalid" } : failure);
  }
  const { next } = page;
  const link =
    next === undefined
      ? {}
      : {
          Link: `<${ctx.linkTo([...partsOf(collection), id, ".history"], nextQuery(query, String(next), "before"))}>; rel="next"`,
        };
  const entries = page.entries.map((entry) => withoutClosedLinks(entry, collection, isClosed));
  return {
    status: 200,
    headers: { "Content-Type": "application/json", ...link },
    body: JSON.stringify({ ...page, entries }),
  };
}

/** A link to a collection whose reading is off is unavailable, as if nobody could read the record. */
function withoutClosedLinks(
  entry: HistoryEntry,
  { relations }: DescribedCollection,
  isClosed: (collection: string) => boolean,
): HistoryEntry {
  const shown = (field: string, value: HistoryField["old"]) => {
    const relation = Object.hasOwn(relations, field) ? relations[field] : undefined;
    return relation !== undefined && value !== null && isClosed(relation.collection) ? { unavailable: true } : value;
  };
  const fields = entry.fields.map((one): HistoryField => {
    const { field, added = [], removed = [] } = one;
    if ("old" in one) {
      return { ...one, old: shown(field, one.old), new: shown(field, one.new) } as HistoryField;
    }
    // A field with several links says it once for both lists.
    return added.length + removed.length > 0 && isClosed(relations[field]?.collection ?? "")
      ? { ...one, added: [], removed: [], unavailable: true }
      : one;
  });
  return { ...entry, fields };
}
