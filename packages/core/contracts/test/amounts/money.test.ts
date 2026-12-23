import assert from "node:assert/strict";
import { test } from "node:test";
import { AmountError, Decimal, Money, type MoneyInput } from "@unpublished/contracts";

const euro = (amount: string) => Money.from({ amount, currency: "EUR" });
const mismatch = { code: "money.currency_mismatch", message: "These amounts have different currencies." };
const written = (value: Money) => JSON.stringify(value);

test("RFC 34 rules 2 and 4: a Money is written with its amount and its currency, and read again", () => {
  const fee = euro("12.50");
  assert.equal(written(fee), '{"amount":"12.5","currency":"EUR"}');
  assert.ok(Money.from(JSON.parse(written(fee))).equals(fee));
  assert.deepEqual([String(fee.amount), fee.currency], ["12.5", "EUR"]);
  assert.equal(Money.from(fee), fee);
  assert.equal(written(Money.from({ amount: Decimal.from(3), currency: "JPY" })), '{"amount":"3","currency":"JPY"}');
});

test("RFC 34 rule 2: anything else is refused", () => {
  for (const currency of ["eur", "EURO", "EU", "", "EUR\n", undefined, 978, new String("EUR")]) {
    assert.throws(() => Money.from({ amount: "1", currency } as never), {
      name: "TypeError",
      message: 'A currency has three letters from A to Z, such as "EUR".',
    });
    assert.throws(() => Money.sum([], currency as never), TypeError);
  }
  for (const value of ["12 EUR", 12, null, undefined, Decimal.from("1"), {}, [], { currency: "EUR" }]) {
    assert.throws(() => Money.from(value as never), TypeError);
  }
  assert.throws(() => euro("1e3"), TypeError);
  assert.throws(() => euro(`1${"0".repeat(1000)}`), RangeError);
});

test("RFC 34 rule 3: nothing of what only looks like a Money runs, and nobody can change one", () => {
  const never = () => assert.fail("its code ran");
  const fee = euro("1");
  const getters = Object.defineProperties({}, { amount: { get: never }, currency: { get: never } }) as MoneyInput;
  const inherited = Object.create(fee) as MoneyInput;
  for (const other of [getters, inherited]) {
    for (const method of ["plus", "minus", "compare", "equals"] as const) {
      assert.throws(() => fee[method](other), TypeError);
    }
  }
  for (const object of [fee, Object.getPrototypeOf(fee), Object.getPrototypeOf(fee).constructor, Money]) {
    assert.ok(Object.isFrozen(object));
  }
  const { constructor: Made } = fee as unknown as { constructor: new (...given: unknown[]) => unknown };
  assert.throws(() => new Made(Symbol("own"), "1", "x"), TypeError);
  assert.notDeepEqual(euro("1"), euro("2"));
});

test("RFC 34 rules 4 and 5: a Money is no text and no number", () => {
  const [fee, other] = [euro("2"), euro("10")] as unknown as [number, number];
  const refused = {
    name: "TypeError",
    message: "A Money is no text and no number. Use its amount and its currency.",
  };
  const wrong = [
    () => String(fee),
    () => `${fee}`,
    () => fee.toString(),
    () => [fee].join(),
    () => Number(fee),
    () => fee + 1,
    () => fee < other,
  ];
  for (const one of wrong) {
    assert.throws(one, refused);
  }
});

test("RFC 34 rules 10 and 11: calculating keeps the currency", () => {
  const fee = euro("19.99");
  const results = [fee.plus(euro("0.01")), fee.minus({ amount: 20, currency: "EUR" }), fee.times("0.9"), fee.negated()];
  assert.deepEqual(
    [...results, fee.negated().absolute()].map((one) => [String(one.amount), one.currency]),
    ["20", "-0.01", "17.991", "-19.99", "19.99"].map((amount) => [amount, "EUR"]),
  );
  assert.deepEqual([fee.compare(euro("20")), fee.equals(euro("19.990"))], [-1, true]);
  assert.throws(() => fee.times(fee as never), TypeError);
});

test("RFC 34 rules 10 and 12: two currencies never meet, also not for an amount of 0", () => {
  const dollars = { amount: "7", currency: "USD" };
  for (const amount of ["10", "0"]) {
    for (const method of ["plus", "minus", "compare", "equals"] as const) {
      assert.throws(() => euro(amount)[method](dollars), mismatch);
      assert.throws(() => Money.from(dollars)[method](euro(amount)), mismatch);
    }
    assert.throws(() => Money.sum([euro(amount), dollars], "EUR"), mismatch);
    assert.throws(() => Money.sum([euro(amount)], "USD"), mismatch);
  }
  assert.throws(
    () => euro("1").plus(dollars),
    (error) => error instanceof AmountError,
  );
});

test("RFC 34 rule 12: a list has the named currency, also an empty one", () => {
  const sums = [Money.sum([], "EUR"), Money.sum([euro("1.5"), { amount: 2, currency: "EUR" }], "EUR")];
  assert.deepEqual(sums.map(written), ['{"amount":"0","currency":"EUR"}', '{"amount":"3.5","currency":"EUR"}']);
  assert.throws(() => Money.sum("EUR" as never, "EUR"), { name: "TypeError", message: "This is no list of values." });
});
