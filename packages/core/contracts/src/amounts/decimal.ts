// A number with all its digits, for calculating in code (RFC 34 rules 1 to 9). No error shows a value.
export type DecimalInput = string | number | bigint | Decimal;
export interface Decimal {
  plus(other: DecimalInput): Decimal;
  minus(other: DecimalInput): Decimal;
  times(other: DecimalInput): Decimal;
  negated(): Decimal;
  absolute(): Decimal;
  compare(other: DecimalInput): -1 | 0 | 1;
  equals(other: DecimalInput): boolean;
  toString(): string;
  toJSON(): string;
}

/** `units` divided by 10 as often as `scale` says. */
interface Parts {
  readonly units: bigint;
  readonly scale: number;
}

const mostDigits = 1000;
/** With a sign and a point. */
const mostCharacters = mostDigits + 2;
const tooLarge = 10n ** BigInt(mostDigits);
// The form of a `decimal` in an input (RFC 14 rule 45).
const form = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;

const refuseSize = (): never => {
  throw new RangeError(`This number has more than ${mostDigits} digits.`);
};
/** Only this file has it, so nobody makes a value with parts that do not fit. */
const own = Symbol("own");
// Two values are different for `assert.deepEqual` and in the console. Neither of them sees a private field.
const seen: unique symbol = Symbol("value");

class DecimalValue implements Decimal {
  readonly #parts: Parts;
  readonly [seen]: string;

  constructor(key: symbol, parts: Parts, text: string) {
    if (key !== own) {
      throw new TypeError("Write Decimal.from(value).");
    }
    this.#parts = parts;
    this[seen] = text;
    Object.freeze(this);
  }

  /** Undefined for anything else, also for what only looks like one. Nothing of it runs. */
  static partsIn(value: object): Parts | undefined {
    return #parts in value ? value.#parts : undefined;
  }

  plus(other: DecimalInput): Decimal {
    return add([this.#parts, partsOf(other)]);
  }
  minus(other: DecimalInput): Decimal {
    return add([this.#parts, minus(partsOf(other))]);
  }
  times(other: DecimalInput): Decimal {
    const { units, scale } = partsOf(other);
    return fromParts({ units: this.#parts.units * units, scale: this.#parts.scale + scale });
  }
  negated(): Decimal {
    return fromParts(minus(this.#parts));
  }
  absolute(): Decimal {
    return this.#parts.units < 0n ? this.negated() : this;
  }
  compare(other: DecimalInput): -1 | 0 | 1 {
    const { units } = sumOf([this.#parts, minus(partsOf(other))]);
    return units < 0n ? -1 : units > 0n ? 1 : 0;
  }
  equals(other: DecimalInput): boolean {
    return this.compare(other) === 0;
  }
  toString(): string {
    return textOf(this.#parts);
  }
  toJSON(): string {
    return textOf(this.#parts);
  }
  /** Only for a text. JavaScript would calculate with a rounded number, and compare two texts letter by letter. */
  [Symbol.toPrimitive](hint: string): string {
    if (hint !== "string") {
      throw new TypeError("Calculate with plus, minus and times, and compare with compare and equals.");
    }
    return textOf(this.#parts);
  }
}
Object.freeze(DecimalValue.prototype);
Object.freeze(DecimalValue);

const minus = ({ units, scale }: Parts): Parts => ({ units: -units, scale });

function textOf({ units, scale }: Parts): string {
  const digits = String(units < 0n ? -units : units).padStart(scale + 1, "0");
  const point = digits.length - scale;
  return `${units < 0n ? "-" : ""}${digits.slice(0, point)}${scale === 0 ? "" : "."}${digits.slice(point)}`;
}

/** Without zeros at the end of the fraction. Each part comes from values of at most 1,000 digits, so this is quick. */
export function fromParts({ units, scale }: Parts): Decimal {
  const zeros = units === 0n ? scale : (/0*$/.exec(String(units))?.[0].length ?? 0);
  const drop = Math.min(zeros, scale);
  const parts = { units: units / 10n ** BigInt(drop), scale: scale - drop };
  const text = textOf(parts);
  return text.replace(/[-.]/g, "").length > mostDigits ? refuseSize() : new DecimalValue(own, parts, text);
}

/** Only the result has to fit, so the order of a list does not matter. */
function sumOf(all: Iterable<Parts>): Parts {
  let [units, scale] = [0n, 0];
  for (const one of all) {
    const both = Math.max(scale, one.scale);
    units = units * 10n ** BigInt(both - scale) + one.units * 10n ** BigInt(both - one.scale);
    scale = both;
  }
  return { units, scale };
}
const add = (all: Iterable<Parts>) => fromParts(sumOf(all));

function partsIn(text: string): Parts {
  if (text.length > mostCharacters) {
    return refuseSize(); // Before anything reads it.
  }
  const [, sign = "", whole, fraction = ""] = form.exec(text) ?? [];
  if (whole === undefined) {
    throw new TypeError('This text is no number such as "19.99".');
  }
  if (whole.length + fraction.length > mostDigits) {
    return refuseSize();
  }
  return { units: BigInt(sign + whole + fraction), scale: fraction.length };
}

export function partsOf(value: unknown): Parts {
  if (typeof value === "string") {
    return partsIn(value);
  }
  if (typeof value === "bigint") {
    return value >= tooLarge || value <= -tooLarge ? refuseSize() : { units: value, scale: 0 };
  }
  if (typeof value === "number") {
    if (Number.isSafeInteger(value)) {
      return { units: BigInt(value), scale: 0 };
    }
    throw new TypeError('A number has to be whole and at most 2^53 - 1. Write another one as a text, such as "19.99".');
  }
  const parts = typeof value === "object" && value !== null ? DecimalValue.partsIn(value) : undefined;
  if (parts === undefined) {
    throw new TypeError('A Decimal is made of a text such as "19.99", a whole number, a bigint or a Decimal.');
  }
  return parts;
}

/** What only looks like one is none, and nothing of it runs. */
export const isDecimal = (value: unknown): value is Decimal =>
  typeof value === "object" && value !== null && DecimalValue.partsIn(value) !== undefined;

const from = (value: DecimalInput): Decimal => fromParts(partsOf(value));

/** Each value of a list. A text is refused: it would give its digits one by one. */
export function* listed<T>(values: Iterable<T>): Generator<T> {
  if (typeof values !== "object" || values === null || !(Symbol.iterator in values)) {
    throw new TypeError("This is no list of values.");
  }
  yield* values;
}
function* partsOfEach(values: Iterable<DecimalInput>): Generator<Parts> {
  for (const value of listed(values)) {
    yield partsOf(value);
  }
}

export const Decimal: {
  from(value: DecimalInput): Decimal;
  sum(values: Iterable<DecimalInput>): Decimal;
} = Object.freeze({ from, sum: (values: Iterable<DecimalInput>) => add(partsOfEach(values)) });
