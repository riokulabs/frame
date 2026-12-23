import assert from "node:assert/strict";
import { test } from "node:test";
import { Decimal, divideExactly, Money, type RoundingRule, roundExactly } from "@unpublished/contracts";

const rules = ["half away from zero", "half to even", "toward zero"] as const;
/** By each rule, in the order above. */
const rounded = (value: string, digits: number) =>
  rules.map((rule) => String(roundExactly(Decimal.from(value), { digits, rule })));
const divided = (value: string | number, by: string | number, digits: number) =>
  rules.map((rule) => String(divideExactly(Decimal.from(value), by, { digits, rule })));

test("RFC 34 rules 13 and 15: each rule does what its name says, above 0 and below it", () => {
  const cases: [value: string, digits: number, expected: string[]][] = [
    ["0.125", 2, ["0.13", "0.12", "0.12"]],
    ["-0.125", 2, ["-0.13", "-0.12", "-0.12"]],
    ["0.135", 2, ["0.14", "0.14", "0.13"]],
    ["-0.135", 2, ["-0.14", "-0.14", "-0.13"]],
    ["0.1251", 2, ["0.13", "0.13", "0.12"]],
    ["0.1249", 2, ["0.12", "0.12", "0.12"]],
    ["2.5", 0, ["3", "2", "2"]],
    ["99.995", 2, ["100", "100", "99.99"]],
    ["53.973", 2, ["53.97", "53.97", "53.97"]],
    ["-0.001", 2, ["0", "0", "0"]],
    ["7", 38, ["7", "7", "7"]],
  ];
  for (const [value, digits, expected] of cases) {
    assert.deepEqual(rounded(value, digits), expected, value);
  }
});

test("RFC 34 rule 16: the exact quotient is rounded once", () => {
  assert.deepEqual(divided(10, 3, 2), ["3.33", "3.33", "3.33"]);
  assert.deepEqual(divided(20, "-3", 2), ["-6.67", "-6.67", "-6.66"]);
  assert.deepEqual(divided("-1", "-8", 2), ["0.13", "0.12", "0.12"]);
  assert.deepEqual(divided("0.3", "0.1", 0), ["3", "3", "3"]);
  assert.deepEqual(divided(0, -7, 2), ["0", "0", "0"]);
  // Whoever rounds twice sees exactly the half here. These are 1.5 and 2.5 and a little more, and 1.5 and a little less.
  const two = `2${"0".repeat(60)}`;
  assert.deepEqual(divided(`3${"0".repeat(59)}1`, two, 0), ["2", "2", "1"]);
  assert.deepEqual(divided(`5${"0".repeat(59)}1`, two, 0), ["3", "3", "2"]);
  assert.deepEqual(divided(`2${"9".repeat(60)}`, two, 0), ["1", "1", "1"]);
});

test("RFC 34 rule 16: nothing is divided by 0", () => {
  for (const by of [0, "0.00", "-0"]) {
    assert.throws(() => divided(10, by, 2), { name: "RangeError", message: "Nothing can be divided by 0." });
  }
});

test("RFC 34 rules 15 and 16: a Money keeps its currency", () => {
  const fee = (amount: string) => Money.from({ amount, currency: "EUR" });
  for (const rule of rules) {
    assert.equal(JSON.stringify(roundExactly(fee("-0.001"), { digits: 2, rule })), '{"amount":"0","currency":"EUR"}');
  }
  const third = divideExactly(fee("10"), 3, { digits: 2, rule: "half to even" });
  assert.equal(JSON.stringify(third), '{"amount":"3.33","currency":"EUR"}');
});

test("RFC 34 rules 13 and 16: 6,000 generated quotients are the closest ones, a part of them exactly halfway", () => {
  let seed = 16;
  const below = (limit: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % limit;
  };
  let halves = 0;
  for (let index = 0; index < 6000; index++) {
    const digits = below(5);
    const sign = below(2) === 0 ? 1n : -1n;
    // Every third one is n and a half steps, times the divisor.
    const by = BigInt(1 + below(9999));
    const isHalf = index % 3 === 0;
    const steps = BigInt(below(10 ** 6));
    const top = isHalf ? (2n * steps + 1n) * by : BigInt(below(10 ** 9));
    const bottom = isHalf ? 2n * by * 10n ** BigInt(digits) : by;
    const rest = (step: bigint) => {
      const distance = top * 10n ** BigInt(digits) - step * bottom;
      return distance < 0n ? -distance : distance;
    };
    const results = divided(String(sign * top), String(bottom), digits).map((text) => {
      const [whole = "", fraction = ""] = text.replace("-", "").split(".");
      return BigInt(whole + fraction.padEnd(digits, "0"));
    });
    const [away = 0n, even = 0n, cut = 0n] = results;
    assert.ok(cut * bottom <= top * 10n ** BigInt(digits) && rest(cut) < bottom);
    for (const step of [away, even]) {
      assert.ok(2n * rest(step) <= bottom);
    }
    if (2n * rest(away) === bottom) {
      halves += 1;
      assert.deepEqual([away, even], [cut + 1n, cut + (cut % 2n)]);
    }
  }
  assert.ok(halves >= 2000);
});

test("a rule that is none is no silent cut", () => {
  assert.throws(() => roundExactly(Decimal.from("1.5"), { digits: 0, rule: "up" as RoundingRule }), TypeError);
});
