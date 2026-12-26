// How an amount that code has calculated stands in a record, in an output and in a filter (RFC 34 rules 21 and 22).
import { isDecimal } from "./decimal.ts";
import { AmountError, isMoney } from "./money.ts";

/** Of a `Decimal` its text, and of a `Money` its two texts. Anything else stays as it is, and whoever takes it checks it. */
export function plainAmount(value: unknown): unknown {
  if (isDecimal(value)) {
    return value.toString();
  }
  return isMoney(value) ? value.toJSON() : value;
}

interface Place {
  readonly type: string;
  /** Of a `decimal`. */
  readonly precision?: unknown;
  readonly scale?: unknown;
}
const ofMoney = { precision: 19, scale: 4 };

/**
 * The same for a value of a field. Throws `decimal.rounding_needed` if it has more decimal places than the
 * field: nobody has said how to round it. Before the point, more digits than fit are a wrong value, which rounding would not
 * help, so the check of the field says that.
 */
export function amountFor({ type, precision, scale }: Place, value: unknown): unknown {
  if (!(type === "decimal" && isDecimal(value)) && !(type === "money" && isMoney(value))) {
    return value;
  }
  const most = isMoney(value) ? ofMoney : { precision: Number(precision), scale: Number(scale) };
  const [whole = "", after = ""] = (isMoney(value) ? value.amount : value).toString().replace("-", "").split(".");
  if (after.length > most.scale && (whole === "0" || whole.length <= most.precision - most.scale)) {
    const message = `This number has more decimal places than its field, which has ${most.scale}. Name a way to round in "rounds", and use it.`;
    throw new AmountError("decimal.rounding_needed", message, { places: most.scale });
  }
  return plainAmount(value);
}
