// The records of a page as whoever asked may see them (RFC 27 rules 14, 15 and 19).
import type { FoundRecord, Json, Page } from "@unpublished/contracts";
import type { Field } from "@unpublished/schema";
import type { Values, Wanted } from "./statement.ts";

/** One row more than the limit was read. It only says that there are more. */
export function pageOf(wanted: readonly Wanted[], rows: readonly Values[], limit: number): Page {
  return { records: rows.slice(0, limit).map((row) => recordOf(wanted, row)), more: rows.length > limit };
}

function recordOf(wanted: readonly Wanted[], row: Values): FoundRecord {
  // Only a clear yes counts.
  const isShown = ({ needs }: Wanted) => needs.every((grants) => grants.some((grant) => row[grant] === true));
  const restricted = wanted.filter((one) => !isShown(one)).map(({ name }) => name);
  return {
    ...{ id: row.id, version: row.version },
    ...Object.fromEntries(wanted.filter(isShown).map((one) => [one.name, valueIn(one, row)])),
    ...(restricted.length === 0 ? {} : { restricted }),
  } as FoundRecord;
}

/** In the form that a question and an action take (RFC 14 rule 45). */
function valueIn({ field, columns, target }: Wanted, row: Values) {
  const [first = null, second = null] = columns.map((column) => row[column] ?? null);
  switch (field?.type) {
    case "relation":
      return isLinkShown(field, first, target === undefined ? null : row[target]) ? first : { unavailable: true };
    case "state":
      return stateOf(field, first);
    default:
      return valueFrom(field?.type, first, second);
  }
}

type Saved = Values[string];

/** What the columns of a field say together. A state and a relation are the ID that stands there. */
export function valueFrom(type: Field["type"] | undefined, first: Saved = null, second: Saved = null): Json {
  switch (type) {
    case "money":
      return first === null ? null : { amount: first, currency: second };
    case "period":
      return first === null ? null : { start: first, end: second };
    case "zonedDatetime":
      return first === null ? null : { local: first, zone: second };
    default:
      return first;
  }
}

/** The same for a hidden target and for one that is gone. None at all is no secret. */
const isLinkShown = (field: Extract<Field, { type: "relation" }>, id: Values[string], isReadable: unknown) =>
  !("many" in field) && (id === null || isReadable === true);

/** One that the model does not have is given as it stands: a newer release may have it (rule 18). */
const stateOf = ({ states }: Extract<Field, { type: "state" }>, saved: Values[string]) =>
  states.find(({ id }) => id === saved)?.name ?? saved ?? null;
