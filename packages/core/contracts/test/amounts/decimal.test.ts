import assert from "node:assert/strict";
import { test } from "node:test";
import { Decimal, type DecimalInput } from "@unpublished/contracts";

const text = (value: DecimalInput) => String(Decimal.from(value));
const size = { name: "RangeError", message: "This number has more than 1000 digits." };
const noForm = { name: "TypeError", message: 'This text is no number such as "19.99".' };
const noValue = {
  name: "TypeError",
  message: 'A Decimal is made of a text such as "19.99", a whole number, a bigint or a Decimal.',
};
const noNumber = {
  name: "TypeError",
  message: 'A number has to be whole and at most 2^53 - 1. Write another one as a text, such as "19.99".',
};

test("RFC 34 rules 1 and 4: a text, a whole number, a bigint and a Decimal, each with the shortest text", () => {
  const cases: [DecimalInput, string][] = [
    ["19.99", "19.99"],
    ["12.50", "12.5"],
    ["-0.050", "-0.05"],
    ["100", "100"],
    ["100.00", "100"],
    ["-0", "0"],
    ["0.00", "0"],
    ["-0.00", "0"],
    [-0, "0"],
    [2 ** 53 - 1, "9007199254740991"],
    [-12, "-12"],
    [10n ** 20n, "100000000000000000000"],
    [Decimal.from("1.10"), "1.1"],
  ];
  for (const [value, expected] of cases) {
    assert.equal(text(value), expected);
    assert.equal(JSON.stringify({ a: Decimal.from(value) }), `{"a":"${expected}"}`);
  }
});

test("RFC 34 rule 1: anything else is refused, and the error does not show it", () => {
  for (const wrong of ["1e3", "007", " 1", "1 ", "", "+1", ".5", "5.", "1.2.3", "--1", "1\n", "\u0661", "NaN", "0x1"]) {
    assert.throws(() => Decimal.from(wrong), noForm, wrong);
  }
  for (const wrong of [19.99, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
    assert.throws(() => Decimal.from(wrong), noNumber);
  }
  for (const wrong of [undefined, null, true, Symbol("1"), [], ["1"], {}, () => "1", new String("1"), new Number(1)]) {
    assert.throws(() => Decimal.from(wrong as never), noValue);
  }
});

test("RFC 34 rule 3: what only looks like a Decimal is refused, and none of its code runs", () => {
  const never = () => assert.fail("its code ran");
  const real = Decimal.from("1");
  const methods = { plus: never, toString: never, toJSON: never, valueOf: never, [Symbol.toPrimitive]: never };
  const lookAlikes = [
    methods,
    Object.create(real),
    Object.create(Object.getPrototypeOf(real)),
    Object.defineProperty({}, "plus", { enumerable: true, get: never }),
    new Proxy(real, { get: never, has: never, getPrototypeOf: never }),
  ];
  for (const other of lookAlikes) {
    assert.throws(() => Decimal.from(other), noValue);
    for (const method of ["plus", "minus", "times", "compare", "equals"] as const) {
      assert.throws(() => real[method](other), noValue);
    }
    assert.throws(() => Decimal.sum([other]), noValue);
  }
});

test("RFC 34 rule 3: nobody can change a Decimal, its methods or how one is made", () => {
  const value = Decimal.from("1.5");
  const sum = value.plus("1");
  assert.deepEqual([String(value), String(sum)], ["1.5", "2.5"]);
  for (const object of [value, Object.getPrototypeOf(value), Object.getPrototypeOf(value).constructor, Decimal]) {
    assert.ok(Object.isFrozen(object));
  }
  const { constructor: Made } = value as unknown as { constructor: new (...given: unknown[]) => unknown };
  assert.throws(() => new Made(Symbol("own"), { units: 5, scale: 0 }, "5"), TypeError);
  // Tests of an app compare values so, and must not find two of them equal that are not.
  assert.notDeepEqual(Decimal.from("1"), Decimal.from("2"));
  assert.deepEqual(Decimal.from("1.0"), Decimal.from(1));
});

test("RFC 34 rule 5: JavaScript cannot calculate with a Decimal or sort by it", () => {
  const [two, ten] = [Decimal.from("2"), Decimal.from("10")] as unknown as [number, number];
  const refused = {
    name: "TypeError",
    message: "Calculate with plus, minus and times, and compare with compare and equals.",
  };
  for (const wrong of [
    () => Number(two),
    () => two + 1,
    () => two < ten,
    () => -two,
    () => ["a"].concat() + (two as never),
  ]) {
    assert.throws(wrong, refused);
  }
  assert.equal(`${two}`, "2");
});

test("RFC 34 rule 6: 1,000 digits fit and one more does not, with every zero that is written", () => {
  const nines = "9".repeat(1000);
  for (const fits of [nines, `-${nines}`, `0.${"9".repeat(999)}`, `-1.${"0".repeat(998)}5`]) {
    assert.equal(text(fits), fits);
  }
  assert.equal(text(BigInt(nines)), nines);
  const tooMany = [`1${nines}`, `0.${nines}`, `-0.${nines}`, `1.${"0".repeat(1000)}`, 10n ** 1000n, -(10n ** 1000n)];
  for (const wrong of tooMany) {
    assert.throws(() => Decimal.from(wrong), size);
  }
  const largest = Decimal.from(nines);
  for (const wrong of [() => largest.plus(1), () => largest.negated().minus(1), () => largest.times("1.1")]) {
    assert.throws(wrong, size);
  }
  // It counts the result, and not what stands in between.
  const small = Decimal.from(`0.${"0".repeat(998)}5`);
  assert.equal(String(small.times(2)), `0.${"0".repeat(997)}1`);
  assert.equal(String(Decimal.sum([nines, 1, -1])), nines);
});

test("RFC 34 rule 6: 0.1 times itself ends at the first result with more than 1,000 digits", () => {
  let value = Decimal.from("0.1");
  let count = 1;
  assert.throws(() => {
    for (; ; count++) {
      value = value.times("0.1");
    }
  }, size);
  assert.equal(count, 999);
  assert.equal(String(value), `0.${"0".repeat(998)}1`);
});

test("S-017.4 a text or a bigint of 50 million digits is refused at once", () => {
  const long = "1".repeat(50_000_000);
  const huge = 1n << 160_000_000n;
  const start = performance.now();
  assert.throws(() => Decimal.from(long), size);
  assert.throws(() => Decimal.from(huge), size);
  assert.throws(() => Decimal.from(-huge), size);
  // Reading or writing so many digits takes more than 30 seconds. Refusing takes far less than one, also on a busy computer.
  assert.ok(performance.now() - start < 5000);
});

test("RFC 34 rules 7 to 9: calculating loses no digit", () => {
  const price = Decimal.from("19.99");
  const results = [
    price.times(3),
    price.plus(price).plus(price),
    price.minus("20"),
    price.negated(),
    price.negated().absolute(),
    Decimal.from("0.1").plus("0.2"),
    Decimal.from("12.5").times("0.8"),
    Decimal.sum([price, "19.99", 1, 2n]),
    Decimal.sum([]),
    Decimal.sum(new Set(["1", "2.5"])),
  ];
  assert.deepEqual(results.map(String), [
    ...["59.97", "59.97", "-0.01", "-19.99", "19.99", "0.3", "10", "42.98", "0", "3.5"],
  ]);
  const order = ["10", "9", "-1", "9.50", "0"].map(Decimal.from).sort((a, b) => a.compare(b));
  assert.deepEqual(order.map(String), ["-1", "0", "9", "9.5", "10"]);
  assert.deepEqual([price.compare("19.990"), price.compare(20), price.compare("-20")], [0, -1, 1]);
  assert.deepEqual([Decimal.from("12.5").equals("12.50"), price.equals("19.98")], [true, false]);
});

test("RFC 34 rule 8: only a list can be added up", () => {
  for (const wrong of ["123", 5, undefined, null, {}]) {
    assert.throws(() => Decimal.sum(wrong as never), { name: "TypeError", message: "This is no list of values." });
  }
  assert.throws(() => Decimal.sum(["1", 0.5]), noNumber);
});

test("RFC 34 rule 7: 5,000 generated pairs give what fractions of whole numbers give", () => {
  let seed = 34;
  const below = (limit: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % limit;
  };
  const generated = () => {
    const digits = (count: number) => Array.from({ length: count }, () => below(10)).join("");
    const [whole, scale] = [BigInt(digits(1 + below(25))), below(20)];
    const [fraction, sign] = [digits(scale), below(2) === 0 ? "" : "-"];
    const written = `${sign}${whole}${scale === 0 ? "" : `.${fraction}`}`;
    return { written, top: BigInt(`${sign}${whole}${fraction}`), bottom: 10n ** BigInt(scale) };
  };
  for (let index = 0; index < 5000; index++) {
    const [a, b] = [generated(), generated()];
    const one = Decimal.from(a.written);
    const [left, right, both] = [a.top * b.bottom, b.top * a.bottom, a.bottom * b.bottom];
    const expected: [Decimal, bigint][] = [
      [one.plus(b.written), left + right],
      [one.minus(b.written), left - right],
      [one.times(b.written), a.top * b.top],
    ];
    for (const [result, top] of expected) {
      const [, sign, whole, fraction = ""] = /^(-?)(\d+)(?:\.(\d*[1-9]))?$/.exec(String(result)) ?? [];
      const units = BigInt(`${sign}${whole}${fraction}`);
      assert.equal(units * both, top * 10n ** BigInt(fraction.length), `${a.written} and ${b.written}`);
    }
    assert.equal(one.compare(b.written), left < right ? -1 : Number(left > right));
  }
});
