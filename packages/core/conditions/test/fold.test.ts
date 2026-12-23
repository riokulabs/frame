import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fold, foldNumber } from "@unpublished/conditions";
import { makeFoldTable } from "../src/fold/make-fold-table.ts";

test("RFC 40 rule 27: capital letters and accents do not count, and nothing else changes", () => {
  const cases: [text: string, folded: string][] = [
    ["Ä", "a"],
    ["É é", "e e"],
    ["ΟΔΟΣ οδός", "οδοσ οδοσ"],
    ["İ", "i"],
    ["Ё й", "е и"],
    ["ǰ ẖ", "j h"],
    ["Ａ１", "ａ１"],
    ["Ệ", "e"],
    // Outside the first 65,536 characters.
    ["𐐀", "𐐨"],
    // A sign that no form of this letter has.
    ["x\u0301", "x"],
    // Signs that stand alone.
    ["\u0301", ""],
    ["1\u0301 \u036f", "1 "],
    // Letters of their own.
    ["ß ẞ", "ß ß"],
    ["Ø ø Ł ł", "ø ø ł ł"],
    // What has no capital and no small form.
    ["12-B, ≠ ∉ 日本 が", "12-b, ≠ ∉ 日本 が"],
    // Not in the form NFC.
    ["A\u0308", "a"],
    ["\u212b \u212a", "a k"],
    ["か\u3099", "が"],
    // Not one of those signs, and nothing here joins it.
    ["x\u3099", "x\u3099"],
    ["\ud800A", "\ud800a"],
    ["", ""],
  ];
  for (const [text, folded] of cases) {
    assert.equal(fold(text), folded, JSON.stringify(text));
  }
});

test("RFC 40 rule 27: the signs from U+0300 to U+036F go, and those behind them stay", () => {
  assert.equal(fold("a\u0300b\u036fc\u0483\u20d7"), "abc\u0483\u20d7");
});

test("RFC 40 rule 28: the table has the number 1 and is what its script makes from Unicode 17", () => {
  assert.equal(foldNumber, 1);
  assert.equal(process.versions.unicode, "17.0", "with another Unicode the table stays, and only this test changes");
  const file = new URL("../src/fold/fold-1.generated.ts", import.meta.url);
  assert.equal(readFileSync(file, "utf8"), makeFoldTable());
});

test("RFC 40 rule 27: folding twice changes nothing, and the form in which a text comes does not count", () => {
  // Two parts join once the sign between them is gone.
  assert.equal(fold("\u1100\u034f\u1161"), "\uac00");
  assert.equal(fold("\u09c7\u0301\u09be"), "\u09cb");
  const parts = ["a", "É", "Σ", "ς", "\u0300", "\u0327", "\u1100", "\u1161", "\u11a8", "か", "\u3099", "ß", "≠"];
  for (const text of parts.flatMap((a) => parts.flatMap((b) => parts.map((c) => `${a}${b}${c}`)))) {
    const folded = fold(text);
    assert.equal(fold(folded), folded, JSON.stringify(text));
    assert.equal(fold(text.normalize("NFD")), folded, JSON.stringify(text));
  }
});

test("RFC 40 rule 27: no folded character has a small form or changes when it is folded again", () => {
  for (let code = 0; code <= 0x10ffff; code += 1) {
    const folded = fold(String.fromCodePoint(code));
    assert.ok(fold(folded) === folded && folded.toLowerCase() === folded, `U+${code.toString(16)}`);
  }
});
