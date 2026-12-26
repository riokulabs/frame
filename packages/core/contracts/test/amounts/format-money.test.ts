import assert from "node:assert/strict";
import { test } from "node:test";
import { Money } from "@unpublished/contracts";

const shown = (amount: string, currency: string, language: string) => Money.from({ amount, currency }).format(language);
/** Languages put a space there at which no line breaks. */
const space = "\u00a0";

test("S-108: an amount reads as people write it, with the digits of its currency", () => {
  const cases: [string, string, string, string][] = [
    ["120.0000", "EUR", "en", "€120.00"],
    ["120.0000", "EUR", "de", `120,00${space}€`],
    ["-1234567.5", "EUR", "de", `-1.234.567,50${space}€`],
    ["120", "JPY", "en", "¥120"],
    ["1.5", "KWD", "en", `KWD${space}1.500`],
    ["5", "XXQ", "en", `XXQ${space}5.00`], // Nobody knows this one, but a record can hold it.
    ["1234.5", "EUR", "ar-EG", `\u200f١٬٢٣٤٫٥٠${space}€`],
  ];
  for (const [amount, currency, language, text] of cases) {
    assert.equal(shown(amount, currency, language), text);
  }
});

test("S-108: more digits than the currency has are shown, and nothing is rounded", () => {
  assert.equal(shown("0.0051", "EUR", "en"), "€0.0051");
  assert.equal(shown("-0.0051", "EUR", "en"), "-€0.0051");
  assert.equal(shown("120.5", "JPY", "en"), "¥120.5");
  assert.equal(shown("1.23456", "KWD", "en"), `KWD${space}1.23456`);
  const large = "123456789012345678901234567890.1234";
  assert.equal(shown(large, "EUR", "en"), "€123,456,789,012,345,678,901,234,567,890.1234");
});

test("S-108: an amount of any length is shown digit by digit, or refused", () => {
  const digits = (length: number) => Array.from({ length }, (_, at) => 1 + ((at * 7) % 9)).join("");
  const refused = { name: "RangeError", message: "This amount has too many digits to be shown." };
  for (let length = 1; length < 1000; length += 1) {
    const whole = `-${digits(length)}`;
    const places = `${digits(Math.min(308, 1000 - length))}.${digits(length)}`;
    const checks = [
      { amount: whole, fits: length <= 308, digits: `${whole}.00` },
      { amount: places, fits: length <= 100, digits: length === 1 ? `${places}0` : places },
    ];
    for (const { amount, fits, digits } of checks) {
      if (fits) {
        assert.equal(shown(amount, "EUR", "en").replace(/[€,]/gu, ""), digits);
      } else {
        assert.throws(() => shown(amount, "EUR", "en"), refused);
      }
    }
  }
});

test("S-108: a language that is not there is refused, and never replaced by that of the server", () => {
  const message = 'Node.js does not have this language. Write one such as "en" or "de-AT", with a hyphen.';
  const wrong = ["xx", "", "en_US", "en-", ["en"], 5, undefined, null, `en-x-${"a1-".repeat(100)}b`];
  for (const language of wrong) {
    assert.throws(() => shown("12.34", "EUR", language as string), { name: "TypeError", message });
  }
});

test("S-108: what writes one language is made once, and not kept for every language that people send", (t) => {
  const made = t.mock.method(Intl, "NumberFormat").mock;
  const madeFor = (languages: readonly string[]) => {
    const before = made.callCount();
    for (const language of languages) {
      shown("12.34", "CHF", language);
    }
    return made.callCount() - before;
  };
  assert.equal(madeFor(Array(1000).fill("fr")), 1);
  assert.equal(madeFor(Array.from({ length: 200 }, (_, at) => `en-x-a${at}`)), 200);
  assert.equal(madeFor(["fr"]), 1);
});

test("a language has to be named", () => {
  // @ts-expect-error Whoever reads the text decides it, and not the server.
  assert.throws(() => Money.from({ amount: "1", currency: "EUR" }).format(), TypeError);
});
