// The only two ways to lose a digit: rounding and dividing, each by a rule that stands in the definition (RFC 34 rules
// 13, 15 and 16).
import { type Decimal, type DecimalInput, fromParts, partsOf } from "./decimal.ts";
import { Money } from "./money.ts";

export type RoundingRule = "half away from zero" | "half to even" | "toward zero";
export interface Rounding {
  /** After the point, 0 to 38. */
  readonly digits: number;
  readonly rule: RoundingRule;
}

/** Whether the last digit goes up by one. `half` compares what is left over with a half, and `last` is that digit. */
const goesUp: Readonly<Record<RoundingRule, (half: bigint, last: bigint) => boolean>> = {
  "half away from zero": (half) => half >= 0n,
  "half to even": (half, last) => half > 0n || (half === 0n && last % 2n === 1n),
  "toward zero": () => false,
};

function divide(value: DecimalInput, by: DecimalInput, { digits, rule }: Rounding): Decimal {
  const [top, bottom] = [partsOf(value), partsOf(by)];
  if (bottom.units === 0n) {
    throw new RangeError("Nothing can be divided by 0.");
  }
  // In whole numbers, and without the sign: each rule does the same below 0 as above it.
  const size = (units: bigint) => (units < 0n ? -units : units);
  const dividend = size(top.units) * 10n ** BigInt(bottom.scale + digits);
  const divisor = size(bottom.units) * 10n ** BigInt(top.scale);
  const cut = dividend / divisor;
  const half = 2n * (dividend % divisor) - divisor;
  const rounded = goesUp[rule](half, cut) ? cut + 1n : cut;
  return fromParts({ units: top.units < 0n === bottom.units < 0n ? rounded : -rounded, scale: digits });
}

/** The exact quotient, rounded once. A `Money` keeps its currency. */
export function divideExactly<T extends Decimal | Money>(value: T, by: DecimalInput, rounding: Rounding): T {
  const isMoney = "currency" in value;
  const divided = divide(isMoney ? value.amount : value, by, rounding);
  return (isMoney ? Money.from({ amount: divided, currency: value.currency }) : divided) as T;
}

export const roundExactly = <T extends Decimal | Money>(value: T, rounding: Rounding): T =>
  divideExactly(value, 1, rounding);
