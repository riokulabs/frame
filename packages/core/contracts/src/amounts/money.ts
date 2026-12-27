// An amount with its currency (RFC 34 rules 2 to 5 and 10 to 12). No error shows an amount or a currency.
import { Decimal, type DecimalInput, listed } from "./decimal.ts";
import { formatMoney } from "./format-money.ts";

export type MoneyInput = Money | { readonly amount: DecimalInput; readonly currency: string };
export interface Money {
  readonly amount: Decimal;
  readonly currency: string;
  plus(other: MoneyInput): Money;
  minus(other: MoneyInput): Money;
  times(factor: DecimalInput): Money;
  negated(): Money;
  absolute(): Money;
  compare(other: MoneyInput): -1 | 0 | 1;
  equals(other: MoneyInput): boolean;
  /**
   * As people write it: `€120.00` for "en", `120,00 €` for "de". Nothing is rounded. Throws a `TypeError` for a language that
   * Node.js does not have, and a `RangeError` for an amount that it cannot show with all digits.
   */
  format(language: string): string;
  toJSON(): { readonly amount: string; readonly currency: string };
}

export class AmountError extends Error {
  readonly code: "decimal.rounding_needed" | "money.currency_mismatch";
  /** With `decimal.rounding_needed`: how many decimal places the field has. */
  readonly places: number | undefined;
  /** The field, if whoever asked may read it. */
  readonly fields: readonly string[];

  constructor(
    code: AmountError["code"],
    message: string,
    { places, fields = [] }: { readonly places?: number | undefined; readonly fields?: readonly string[] } = {},
  ) {
    super(message);
    this.code = code;
    this.places = places;
    this.fields = fields;
  }
}

/** Only this file has it, so nobody makes a value that was not checked. */
const own = Symbol("own");
const noText = (): never => {
  throw new TypeError("A Money is no text and no number. Use its amount and its currency.");
};

class MoneyValue implements Money {
  readonly #isOne = true;
  readonly amount: Decimal;
  readonly currency: string;

  constructor(key: symbol, amount: Decimal, currency: string) {
    if (key !== own) {
      throw new TypeError("Write Money.from(value).");
    }
    this.amount = amount;
    this.currency = currency;
    Object.freeze(this);
  }

  static isOne(value: object): value is MoneyValue {
    return #isOne in value;
  }

  plus(other: MoneyInput): Money {
    return this.#with(this.amount.plus(amountIn(other, this.currency)));
  }
  minus(other: MoneyInput): Money {
    return this.#with(this.amount.minus(amountIn(other, this.currency)));
  }
  times(factor: DecimalInput): Money {
    return this.#with(this.amount.times(factor));
  }
  negated(): Money {
    return this.#with(this.amount.negated());
  }
  absolute(): Money {
    return this.#with(this.amount.absolute());
  }
  compare(other: MoneyInput): -1 | 0 | 1 {
    return this.amount.compare(amountIn(other, this.currency));
  }
  equals(other: MoneyInput): boolean {
    return this.compare(other) === 0;
  }
  format(language: string): string {
    return formatMoney(this.amount.toString(), this.currency, language);
  }
  toJSON(): { readonly amount: string; readonly currency: string } {
    return { amount: this.amount.toJSON(), currency: this.currency };
  }
  toString(): string {
    return noText();
  }
  [Symbol.toPrimitive](): string {
    return noText();
  }

  #with(amount: Decimal): Money {
    return new MoneyValue(own, amount, this.currency);
  }
}
Object.freeze(MoneyValue.prototype);
Object.freeze(MoneyValue);

/** What only looks like one is none, and nothing of it runs. */
export const isMoney = (value: unknown): value is Money =>
  typeof value === "object" && value !== null && MoneyValue.isOne(value);

function checkedCurrency(currency: unknown): string {
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
    throw new TypeError('A currency has three letters from A to Z, such as "EUR".');
  }
  return currency;
}

function from(value: MoneyInput): Money {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("A Money is made of an object with an amount and a currency.");
  }
  if (MoneyValue.isOne(value)) {
    return value;
  }
  // No getter runs. One could give another amount each time.
  const [amount, currency] = ["amount", "currency"].map(
    (key): unknown => Object.getOwnPropertyDescriptor(value, key)?.value,
  );
  return new MoneyValue(own, Decimal.from(amount as DecimalInput), checkedCurrency(currency));
}

/** Zero in another currency is refused as well: it would hide that two lists were mixed. */
function amountIn(value: MoneyInput, currency: string): Decimal {
  const other = from(value);
  if (other.currency !== currency) {
    throw new AmountError("money.currency_mismatch", "These amounts have different currencies.");
  }
  return other.amount;
}
function* amountsIn(values: Iterable<MoneyInput>, currency: string): Generator<Decimal> {
  for (const value of listed(values)) {
    yield amountIn(value, currency);
  }
}

export const Money: {
  from(value: MoneyInput): Money;
  sum(values: Iterable<MoneyInput>, currency: string): Money;
} = Object.freeze({
  from,
  sum: (values: Iterable<MoneyInput>, currency: string) => {
    const checked = checkedCurrency(currency);
    return new MoneyValue(own, Decimal.sum(amountsIn(values, checked)), checked);
  },
});
