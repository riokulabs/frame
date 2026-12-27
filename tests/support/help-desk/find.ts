// Reads the records in memory as RFC 27 says, for one collection: no order, no next page, no record that comes along.
// For trying and for tests only.
import type { Access, Principal } from "@unpublished/access";
import { holds, loadedPart, needsOf, type Part, plainOf } from "@unpublished/conditions";
import { RaisedDataError, readQuestion } from "@unpublished/data";
import type { Model } from "@unpublished/schema";
import type { Kept } from "./help-desk.ts";
import { keyOf, loadedIn, namesIn } from "./loaded.ts";

interface Given {
  readonly model: Model;
  readonly ruleOf: Access["ruleOf"];
  readonly everywhere: Access["everywhere"];
  readonly kept: readonly Kept[];
  readonly reader: Principal;
}

export function findIn({ model, ruleOf, everywhere, kept, reader }: Given, input: unknown) {
  const read = readQuestion(model, input);
  const collection = model.collections.find(
    ({ owner, id }) => owner === read.collection?.owner && id === read.collection.id,
  );
  const rule = collection && ruleOf([reader], `${collection.name}.read`);
  if (collection === undefined || rule === undefined || rule.never) {
    throw new RaisedDataError("access.denied", "There is no such collection, or you may not read it.");
  }
  if (!read.ok) {
    throw new RaisedDataError(
      read.code,
      "The question has a mistake.",
      read.faults.map(({ field }) => String(field)),
    );
  }
  const { where, select, limit = kept.length, include, sort, after } = read.question;
  const { offset, count } = input as { offset?: unknown; count?: unknown };
  if (include.length + sort.length > 0 || [after, offset, count].some((part) => part !== undefined)) {
    throw new Error("The records in memory cannot do this: include, sort, after, offset and count.");
  }
  const nameOf = namesIn(collection);
  const loaded = loadedIn(collection);
  const asked = where && plainOf(where, () => ({ or: [] }));
  const isOpen = (part: Part) => "system" in loadedPart(part) || everywhere([reader], collection, loadedPart(part));
  if (asked && !needsOf(asked).fields.every(isOpen)) {
    throw new RaisedDataError("access.field_not_readable", "You may not read a field of this filter everywhere.");
  }
  const fitting = kept
    .filter((record) => record.collection === collection.name && holds(rule.where, loaded(record), rule.params))
    .filter((record) => asked === undefined || holds(asked, loaded(record)));
  /** Of the customer behind a ticket, whoever may read no customer sees only that there is something. */
  const isHidden = (name: string | undefined) => name === "requester" && ruleOf([reader], "customer.read").never;
  const shownIn = (record: Kept, name = "") => (isHidden(name) ? { unavailable: true } : (record[name] ?? null));
  const records = fitting.slice(0, limit).map((record) => {
    const covers = (field: string) =>
      rule.sides.every(({ parts }) =>
        parts.some((part) => part.fields.has(field) && holds(part.before, loaded(record), rule.params)),
      );
    const wanted = select?.map(keyOf) ?? [...nameOf.keys()];
    const fields = wanted.filter((field) => nameOf.has(field));
    const restricted = fields.filter((field) => !covers(field)).map((field) => nameOf.get(field));
    const values = fields.filter(covers).map((field) => [nameOf.get(field), shownIn(record, nameOf.get(field))]);
    const version = record["version"] ?? 1;
    return { id: record.id, version, ...Object.fromEntries(values), ...(restricted.length > 0 ? { restricted } : {}) };
  });
  return { records, more: fitting.length > limit };
}
