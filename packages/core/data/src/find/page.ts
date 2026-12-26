// The records of a page as whoever asked may see them (RFC 27 rules 14, 15 and 19).
import type { FoundRecord, Json, Page } from "@unpublished/contracts";
import type { Field } from "@unpublished/schema";
import { pointsToSeveral } from "./several-links.ts";
import type { Values, Wanted } from "./statement.ts";

/** One row more than the limit was read. It only says that there are more. */
export function pageOf(wanted: readonly Wanted[], rows: readonly Values[], limit: number): Page {
  const recordOf = recordsFor(wanted);
  return { records: rows.slice(0, limit).map(recordOf), more: rows.length > limit };
}

/** What is the same for every row is worked out here, once. Who may see a field is asked in each row. */
function recordsFor(wanted: readonly Wanted[]): (row: Values) => FoundRecord {
  const fields = wanted.map((one) => ({
    ...{ name: one.name, needs: one.needs, valueIn: readerOf(one) },
    // Several links stand in no column. Whoever wants them reads them for the whole page.
    isLinked: one.field !== undefined && pointsToSeveral(one.field),
  }));
  return (row) => {
    const record: Record<string, unknown> = { id: row["id"], version: row["version"] };
    const restricted: string[] = [];
    for (const { name, needs, valueIn, isLinked } of fields) {
      // Only a clear yes counts.
      const isShown = needs.every((grants) => grants.some((grant) => row[grant] === true));
      if (isShown && !isLinked) {
        record[name] = valueIn(row);
      } else if (!isShown) {
        restricted.push(name);
      }
    }
    if (restricted.length > 0) {
      record["restricted"] = restricted;
    }
    return record as FoundRecord;
  };
}

/** Gives the value in the form that a question and an action take (RFC 14 rule 45). */
function readerOf({ field, columns, target }: Wanted): (row: Values) => Json {
  const at = (column: string | undefined) => (row: Values) => (column === undefined ? null : (row[column] ?? null));
  const [first, second] = [at(columns[0]), at(columns[1])];
  switch (field?.type) {
    case "relation":
      return (row) =>
        isLinkShown(first(row), target === undefined ? null : row[target]) ? first(row) : { unavailable: true };
    case "state":
      return (row) => stateOf(field, first(row));
    default:
      return (row) => valueFrom(field?.type, first(row), second(row));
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
const isLinkShown = (id: Values[string], isReadable: unknown) => id === null || isReadable === true;

/** One that the model does not have is given as it stands: a newer release may have it (rule 18). */
export const stateOf = ({ states }: Extract<Field, { type: "state" }>, saved: Values[string]) =>
  states.find(({ id }) => id === saved)?.name ?? saved ?? null;
