// Adds up a field over the records that whoever asks may see. The database does it, so it is exact, and one statement.
import type { Kinds, Ref } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import { type AnyCollection, type Field, nameIn } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import { columnsOf } from "./columns.ts";
import { refOf } from "./names.ts";
import { sumRows, type Unlimited } from "./statement.ts";

type Amount = Kinds["money"];
/** One text with every digit, or for amounts one for each currency. */
export type Sum = string | readonly Amount[];
export interface Summed {
  readonly name: string;
  readonly part: Ref;
  /** So many digits stand after the point, as when the field is read. */
  readonly digits: number;
}

/** A `float` is none of them: two databases could give two sums. */
export function summedIn(collection: AnyCollection, name: string): Summed {
  const field = collection.fields.find((one) => nameIn(collection, one) === name);
  const digits = field && digitsOf(field);
  if (field === undefined || digits === undefined) {
    const message = `${name}: only an integer, a bigint, a decimal and an amount of money can be added up.`;
    throw new RaisedDataError("input.invalid", message, [name]);
  }
  return { name, part: refOf(field), digits };
}

function digitsOf(field: Field): number | undefined {
  switch (field.type) {
    case "integer":
    case "bigint":
      return 0;
    case "decimal":
      return field.scale;
    case "money":
      return 4;
    default:
      return undefined;
  }
}

/** What the sum over nothing is: `"0.00"` for a field with two digits. */
const zeroOf = ({ digits }: Summed): string => (0).toFixed(digits);

/** Empty values do not count. */
export async function sumOf(session: Session, listed: Unlimited, summed: Summed): Promise<Sum> {
  const [value, currency] = columnsOf(listed.table, summed.part).map(({ name }) => name);
  if (value === undefined) {
    throw new TypeError(`Nobody knows where ${summed.name} stands.`);
  }
  const rows = await sumRows(session, listed, { value, currency });
  return currency === undefined
    ? String(rows[0]?.["total"] ?? zeroOf(summed))
    : rows
        .map((row): Amount => ({ amount: String(row["total"]), currency: String(row["currency"]) }))
        .toSorted((one, other) => (one.currency < other.currency ? -1 : 1));
}
