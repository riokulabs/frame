// RFC 34 rules 21 and 22 on a server: what code has calculated is saved, and found, like the text of it.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { AmountError, Decimal, lt, Money, oneOf, type RecordValues } from "@unpublished/contracts";
import { engine } from "../support/database.ts";
import { asked, changingDesk } from "./support/changing.ts";
import { idOf } from "./support/desk.ts";

const eur = (amount: string) => ({ amount, currency: "EUR" });
/** The largest that fits, a negative one, zero, and one with fewer places than its field. */
const amounts = [
  { rate: "1234.56", fee: eur("999999999999999.9999") },
  { rate: "-0.05", fee: eur("-10.5") },
  { rate: "0", fee: eur("0") },
  { rate: "12.5", fee: eur("1") },
];
type Amounts = (typeof amounts)[number];
/** The same values, each from two others. */
const calculated = ({ rate, fee }: Amounts) => ({
  rate: Decimal.from(rate).minus("0.001").plus("0.001"),
  fee: Money.from(fee).minus(eur("0.00001")).plus(eur("0.00001")),
});

/** A record for each of them. Then the last one gets the values of the first, and the second its own once more. */
async function savedBy(t: TestContext, give: (amounts: Amounts) => object) {
  const desk = await changingDesk(t);
  const changing = { ...asked(), part: { name: "sample.update", asked: true } } as const;
  const change = (number: number, values: Amounts) =>
    desk.act(changing, ({ data }) => data("sample").update(idOf(number), { ...give(values) }, { version: 1 }));
  for (const [index, values] of amounts.entries()) {
    await desk.act({ part: { name: "sample.create" }, head: { action: "sample.create" } }, ({ create }) =>
      create({ id: idOf(20 + index), ...give(values) }, "sample"),
    );
  }
  const [first = assert.fail(), second = assert.fail()] = amounts;
  assert.deepEqual([await change(23, first), await change(21, second)], [{ version: 2 }, { version: 1 }]);
  return desk;
}

test(`${engine}: a calculated amount is saved to the last digit, and its history is that of the text`, async (t) => {
  const texts = await (await savedBy(t, (values) => values)).everything();
  const { sample = [], ...rest } = await (await savedBy(t, calculated)).everything();
  assert.deepEqual({ sample, ...rest }, texts);
  const [first, second, zero] = sample as readonly Readonly<Record<string, unknown>>[];
  assert.deepEqual([first?.["rate"], first?.["fee_amount"]], ["1234.56", "999999999999999.9999"]);
  assert.deepEqual([second?.["rate"], second?.["fee_amount"]], ["-0.05", "-10.5000"]);
  assert.deepEqual([zero?.["rate"], zero?.["fee_amount"], zero?.["fee_currency"]], ["0.00", "0.0000", "EUR"]);
});

test(`${engine}: a filter finds the same by a calculated amount as by its text, and never rounds one`, async (t) => {
  const { act } = await savedBy(t, calculated);
  await act(asked(), async ({ data }) => {
    const samples = data("sample");
    const numbersOf = async (where: object) =>
      (await samples.find({ where, sort: ["id"] })).records.map(({ id }) => Number(id.slice(-2)));
    const [zero, small] = [Decimal.from("1").minus("1"), Decimal.from("0.5").minus("0.55")];
    assert.deepEqual(await numbersOf({ field: "rate", op: "gte", value: zero }), [20, 22, 23]);
    assert.deepEqual(await numbersOf({ field: "rate", op: "in", value: [zero, small] }), [21, 22]);
    const dearest = Money.from(eur("999999999999999")).plus(eur("0.9999"));
    assert.deepEqual(await numbersOf({ field: "fee", op: "lt", value: dearest }), [21, 22]);
    const counts: readonly (readonly [RecordValues, number])[] = [
      [{ rate: small }, 1],
      [{ rate: oneOf([zero, small]) }, 2],
      [{ fee: lt(dearest) }, 2],
      [{ fee: lt(Money.from({ amount: "5", currency: "USD" })) }, 0],
    ];
    for (const [values, count] of counts) {
      assert.equal(await samples.count(values), count);
      assert.equal(await samples.exists(values), count > 0);
      assert.equal((await samples.findOne(values)) !== undefined, count > 0);
    }
    const tooFine = Decimal.from("1.005");
    for (const ask of [
      () => samples.count({ rate: lt(tooFine) }),
      () => numbersOf({ field: "rate", op: "eq", value: tooFine }),
    ]) {
      await assert.rejects(ask, (error) => error instanceof AmountError && error.code === "decimal.rounding_needed");
    }
  });
});
