// Ways to round that stand in a definition by name: what the author wrote, and the two functions that code gets for them.
import { safeValue } from "../safe-text.ts";
import { type Decimal, type DecimalInput, isDecimal } from "./decimal.ts";
import { isMoney, type Money } from "./money.ts";
import { divideExactly, type Rounding, type RoundingRule, roundExactly } from "./round.ts";

/** By the name that code uses, such as "price". */
export type Rounds = Readonly<Record<string, Rounding>>;
/** For a definition without `rounds`: then there is no name to round by. */
export type NoRounds = Readonly<Record<never, never>>;

/** `Names` are those in `rounds` of the definition, so another one does not compile. */
export interface RoundingCode<Names extends string = never> {
  /** Gives the same kind, a `Decimal` or a `Money`. */
  round<T extends Decimal | Money>(value: T, name: Names): T;
  /** Rounds the exact quotient once. */
  divide<T extends Decimal | Money>(value: T, by: DecimalInput, name: Names): T;
}

/** The definition does not name what the code does. */
export class Undeclared extends Error {
  readonly code = "action.undeclared";
}

/** `whose` begins the message for a name that is not in `rounds`. */
export function roundingBy(whose: string, rounds: Rounds): RoundingCode<string> {
  const named = (name: unknown): Rounding => {
    const rounding = typeof name === "string" && Object.hasOwn(rounds, name) ? rounds[name] : undefined;
    if (rounding === undefined) {
      throw new Undeclared(
        `${whose} rounds by ${safeValue(name)}, and its definition does not say so. Add it to rounds.`,
      );
    }
    return rounding;
  };
  return {
    round: (value, name) => roundExactly(amountOf(value), named(name)),
    divide: (value, by, name) => divideExactly(amountOf(value), by, named(name)),
  };
}

/** Nothing of another object runs, also if it looks like one. */
function amountOf<T extends Decimal | Money>(value: T): T {
  if (!isDecimal(value) && !isMoney(value)) {
    throw new TypeError("Only a Decimal or a Money can be rounded. Make one with Decimal.from or Money.from.");
  }
  return value;
}

/** One mistake in `rounds`. `path` leads from there to its place. */
export interface RoundsFault {
  readonly path: readonly string[];
  readonly what: string;
  readonly fix: string;
}

const rules: readonly RoundingRule[] = ["half away from zero", "half to even", "toward zero"];
const mostDigits = 38;
const example = '{ digits: 2, rule: "half to even" }';
const isDigits = (value: unknown) => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= mostDigits;
const isRule = (value: unknown) => rules.some((rule) => rule === value);

/** The good ones, sorted and in a copy that nobody can change, and every mistake in the others. No getter runs. */
export function readRounds(given: unknown): { readonly rounds: Rounds; readonly faults: readonly RoundsFault[] } {
  const entries = entriesOf(given);
  if (entries === undefined) {
    const fix = `write an object such as { price: ${example} }`;
    return { rounds: Object.freeze({}), faults: [{ path: [], what: "has a wrong form", fix }] };
  }
  const faults = entries.flatMap(([name, value]) => faultsIn(name, value));
  const good = entries.filter(([name]) => !faults.some(({ path }) => path[0] === name));
  const rounds = good
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, value]) => {
      const { digits, rule } = Object.fromEntries(entriesOf(value) ?? []) as unknown as Rounding;
      return [name, Object.freeze({ digits, rule })] as const;
    });
  return { rounds: Object.freeze(Object.fromEntries(rounds)), faults };
}

function faultsIn(name: string, value: unknown): readonly RoundsFault[] {
  if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) {
    const fix = "write a small letter, and then only letters and digits";
    return [{ path: [name], what: "is no name for a way to round", fix }];
  }
  const entries = entriesOf(value);
  if (entries === undefined) {
    return [{ path: [name], what: "has a wrong form", fix: `write an object such as ${example}` }];
  }
  const { digits, rule } = Object.fromEntries(entries);
  const wrong = (part: string, fix: string): RoundsFault => ({
    ...{ path: [name, part], what: entries.some(([own]) => own === part) ? "has a wrong form" : "is missing", fix },
  });
  return [
    ...entries
      .filter(([own]) => own !== "digits" && own !== "rule")
      .map(([own]) => ({
        path: [name, own],
        what: "is unknown",
        fix: "take it out, or write one of these: digits, rule",
      })),
    ...(isDigits(digits) ? [] : [wrong("digits", `write a whole number from 0 to ${mostDigits}`)]),
    ...(isRule(rule) ? [] : [wrong("rule", `write one of these: ${rules.map(safeValue).join(", ")}`)]),
  ];
}

/** Of a plain object alone. A getter counts as undefined. */
function entriesOf(value: unknown): readonly (readonly [string, unknown])[] | undefined {
  const isPlain =
    typeof value === "object" && value !== null && [Object.prototype, null].includes(Object.getPrototypeOf(value));
  return isPlain
    ? Object.entries(Object.getOwnPropertyDescriptors(value)).map(([name, entry]) => [name, entry.value])
    : undefined;
}
