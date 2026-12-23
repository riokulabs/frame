// Values that are numbers, and texts that hold one (RFC 14 rule 45).

export function checkInteger(value: unknown, min: number | undefined, max: number | undefined): string | undefined {
  const fits = Number.isSafeInteger(value) && Number(value) >= (min ?? -Infinity) && Number(value) <= (max ?? Infinity);
  if (fits) {
    return undefined;
  }
  const from = min === undefined ? "" : ` from ${min}`;
  const to = max === undefined ? "" : min === undefined ? ` up to ${max}` : ` to ${max}`;
  return `a whole number${from}${to}`;
}

export const checkFloat = (value: unknown): string | undefined =>
  Number.isFinite(value) ? undefined : "a finite number";

const wholeNumber = /^(?:0|-?[1-9][0-9]{0,18})$/;
const lowest = -(2n ** 63n);
const highest = 2n ** 63n - 1n;

export function checkBigint(value: unknown): string | undefined {
  const fits =
    typeof value === "string" && wholeNumber.test(value) && BigInt(value) >= lowest && BigInt(value) <= highest;
  return fits ? undefined : `a text with a whole number from ${lowest} to ${highest}`;
}

const decimalNumber = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;

export function checkDecimal(value: unknown, precision: number, scale: number): string | undefined {
  const [, minus, before = "", after = ""] = (typeof value === "string" && decimalNumber.exec(value)) || [];
  const isZero = before === "0" && /^0*$/.test(after);
  const digitsBefore = before === "0" ? 0 : before.length;
  const fits =
    minus !== undefined && digitsBefore <= precision - scale && after.length <= scale && !(minus === "-" && isZero);
  return fits
    ? undefined
    : `a text with a decimal number: at most ${precision - scale} digits before the point and ${scale} after it`;
}
