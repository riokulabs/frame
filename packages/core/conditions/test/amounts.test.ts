// Amounts of money: only those in the same currency are compared (RFC 21 rules 34, 35, 37 and 38).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Amount,
  type CheckedCondition,
  checkedParams,
  holds,
  type Item,
  type Kind,
  needsOf,
  type Operator,
  type Param,
  type Plain,
  plainOf,
} from "@unpublished/conditions";
import { all, app, fromTasks, is, recordWith, tasks } from "./support/helpdesk.ts";

const kinds: readonly Kind[] = ["filter", "access"];
const fee = app("fld_fee");
const currency = { currencyOf: fee };
const of = (amount: string, name: string): Amount => ({ amount, currency: name });
const euros = of("100", "EUR");
const asks = (op: Operator, value?: Amount | Param): CheckedCondition => ({
  ...{ field: fee, op, form: "decimal", isAmount: true },
  ...(value === undefined ? {} : { value }),
});
const atMost = asks("lte", euros);
const plain = (kind: Kind, condition: CheckedCondition) => plainOf({ kind, condition }, all);
const fits = (kind: Kind, condition: CheckedCondition, value: Item | null, param?: Amount) =>
  holds(plain(kind, condition), recordWith({ fld_fee: value }), { [checkedParams]: { limit: param } });

test("RFC 21 rules 34 and 35: 100 KWD fits neither at most nor not above 100 EUR, and an empty amount only a filter", () => {
  const cases: [value: Amount | null, atMost: boolean, notAtMost: boolean][] = [
    [of("100", "KWD"), false, false],
    [of("5", "USD"), false, false],
    [of("100.00", "EUR"), true, false],
    [of("-500", "EUR"), true, false],
    [of("100.0001", "EUR"), false, true],
  ];
  for (const kind of kinds) {
    for (const condition of [atMost, asks("lte", { param: "limit" })]) {
      for (const [value, isAtMost, isNot] of cases) {
        const both = [fits(kind, condition, value, euros), fits(kind, { not: condition }, value, euros)];
        assert.deepEqual(both, [isAtMost, isNot], `${kind} ${JSON.stringify(value)}`);
      }
    }
    assert.deepEqual([fits(kind, atMost, null), fits(kind, { not: atMost }, null)], [false, kind === "filter"]);
    assert.deepEqual([fits(kind, asks("isEmpty"), null), fits(kind, asks("isEmpty"), of("0", "KWD"))], [true, false]);
  }
});

test("RFC 21 rule 34: each comparison looks at the amount only in its own currency", () => {
  for (const [op, less, same, more] of [
    ["lt", true, false, false],
    ["lte", true, true, false],
    ["gt", false, false, true],
    ["gte", false, true, true],
  ] as const) {
    const answers = (name: string) =>
      ["9", "100", "1000"].map((amount) => fits("filter", asks(op, euros), of(amount, name)));
    assert.deepEqual(answers("EUR"), [less, same, more], op);
    assert.deepEqual(answers("USD"), [false, false, false], op);
  }
});

test("RFC 21 rule 34: amounts are compared to the last of 38 digits, and zeros at the end change nothing", () => {
  const [less, limit, more] = [
    "12345678901234567890123456789012345.677",
    "12345678901234567890123456789012345.678",
    "12345678901234567890123456789012345.679",
  ];
  const answers = (op: Operator, asked: string, amounts: readonly string[]) =>
    amounts.map((amount) => fits("access", asks(op, of(asked, "EUR")), of(amount, "EUR")));
  for (const [op, expected] of [
    ["lt", [true, false, false]],
    ["lte", [true, true, false]],
    ["gt", [false, false, true]],
    ["gte", [false, true, true]],
  ] as const) {
    assert.deepEqual(answers(op, limit, [less, limit, more]), expected, op);
    const isSame = op.endsWith("e");
    assert.deepEqual(answers(op, "100", ["100.00", "100.0", "100"]), [isSame, isSame, isSame], op);
  }
});

test("RFC 21 rule 37: every fee is at most 100 EUR does not fit a ticket with a fee of 5 USD", () => {
  const every = (condition: CheckedCondition): CheckedCondition => ({
    ...{ relation: fromTasks, collection: tasks },
    every: condition,
  });
  const answer = (kind: Kind, condition: CheckedCondition, fees: readonly (Amount | null)[], limit?: Amount) => {
    const params = { [checkedParams]: { limit } };
    const record = recordWith({}, (_, part) => fees.some((one) => holds(part, recordWith({ fld_fee: one }), params)));
    return holds(plain(kind, every(condition)), record, params);
  };
  const [ten, five] = [of("10", "EUR"), of("5", "USD")];
  for (const kind of kinds) {
    for (const condition of [atMost, asks("lte", { param: "limit" })]) {
      assert.equal(answer(kind, condition, [ten, ten], euros), true);
      assert.equal(answer(kind, condition, [ten, five], euros), false);
      assert.equal(answer(kind, { not: condition }, [five], euros), false);
      assert.equal(answer(kind, condition, [ten, null], euros), false);
    }
  }
  assert.equal(answer("access", asks("lte", { param: "limit" }), [ten]), false);
});

test("RFC 21 rule 37: the plain form asks for another currency only where it has to be certain", () => {
  const compared = (op: string, value?: object) => ({ field: fee, op, form: "decimal", ...(value && { value }) });
  const limit = { param: "limit" };
  const inEvery = (kind: Kind, condition: CheckedCondition) => {
    const whole = plain(kind, { relation: fromTasks, collection: tasks, every: condition });
    const [first] = "and" in whole ? whole.and : [whole];
    return first !== undefined && "none" in first && "and" in first.none ? first.none.and[1] : undefined;
  };
  assert.deepEqual(plain("access", { not: atMost }), compared("gt", euros));
  assert.deepEqual(plain("filter", { not: atMost }), { or: [compared("gt", euros), compared("isEmpty")] });
  assert.deepEqual(inEvery("filter", atMost), {
    or: [compared("gt", euros), compared("isEmpty"), compared("isOther", euros)],
  });
  assert.deepEqual(inEvery("filter", { not: atMost }), { or: [compared("lte", euros), compared("isOther", euros)] });
  assert.deepEqual(inEvery("access", asks("lte", limit)), {
    or: [compared("gt", limit), compared("isEmpty"), { isMissing: "limit" }, compared("isOther", limit)],
  });
  assert.deepEqual(inEvery("access", asks("isEmpty")), compared("isPresent"));
  // A number has no currency.
  const number = is(fee, "decimal", "lte", limit);
  assert.deepEqual(inEvery("access", number), {
    or: [compared("gt", limit), compared("isEmpty"), { isMissing: "limit" }],
  });
});

test("RFC 21 rules 34 to 36: the currency of an amount is compared like a text, and a difference is certain", () => {
  const inEuros = is(currency, "text", "eq", "EUR");
  const inOneOf = is(currency, "text", "in", ["EUR", "KWD"]);
  for (const kind of kinds) {
    const answers = (condition: CheckedCondition) =>
      [of("7", "USD"), of("7", "EUR"), null].map((value) => fits(kind, condition, value));
    assert.deepEqual(answers(inEuros), [false, true, false]);
    assert.deepEqual(answers(inOneOf), [false, true, false]);
    assert.deepEqual(answers({ not: inEuros }), [true, false, kind === "filter"]);
    assert.deepEqual(answers({ not: inOneOf }), [true, false, kind === "filter"]);
  }
});

test("RFC 21 rule 38: needsOf names only the amount, never a field for its currency", () => {
  for (const kind of kinds) {
    for (const condition of [is(currency, "text", "eq", "EUR"), { and: [is(currency, "text", "in", []), atMost] }]) {
      assert.deepEqual(needsOf(plain(kind, { not: condition })), { fields: [fee], relations: [] });
    }
  }
});

test("RFC 21 rules 26 and 34: what is no whole amount is never compared with one", () => {
  const compare = (op: string, value: unknown, form = "decimal") => ({ field: fee, op, form, value }) as Plain;
  const cases: [what: string, plain: Plain, value: unknown][] = [
    ["loaded without its currency", compare("lte", euros), { amount: "1" }],
    ["loaded without its currency, and only a gap is asked about", compare("isEmpty", undefined), { amount: "1" }],
    ["loaded without its amount", compare("isEmpty", undefined), { currency: "EUR" }],
    ["loaded with a number", compare("lte", euros), { amount: 1, currency: "EUR" }],
    ["loaded as a list", compare("lte", euros), ["1", "EUR"]],
    ["a promise", compare("isEmpty", undefined), Promise.resolve(of("1", "EUR"))],
    ["only the record has an amount", compare("lte", "100"), of("1", "EUR")],
    ["only the condition has one", compare("lte", euros), "1"],
    ["another currency, and only one has it", compare("isOther", euros), "1"],
    ["a number that asks for another currency", compare("isOther", "100"), "1"],
    ["the value has no currency", compare("lte", { amount: "100" }), of("1", "EUR")],
    ["eq", compare("eq", euros), of("100", "EUR")],
    ["ne", compare("ne", euros), of("1", "USD")],
    ["in", compare("in", [euros]), of("100", "EUR")],
    ["in, with one amount", compare("in", euros), of("100", "EUR")],
    ["contains", compare("contains", euros), of("100", "EUR")],
    ["as a text", compare("lte", euros, "text"), of("100", "EUR")],
    ["the currency of a number", { ...compare("eq", "EUR", "text"), field: currency } as Plain, "1"],
  ];
  for (const [what, condition, value] of cases) {
    assert.throws(() => holds(condition, recordWith({ fld_fee: value as Item })), TypeError, what);
  }
});
