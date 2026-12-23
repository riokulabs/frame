import assert from "node:assert/strict";
import { test } from "node:test";
import { safeText, safeValue } from "@unpublished/contracts";

const cases: [what: string, text: string, shown: string][] = [
  ["a plain name", "comm.notify", "comm.notify"],
  ["one character", "x", "x"],
  ["the first and the last plain character", " ~", " ~"],
  ["quotes and backslashes in a plain text", 'a"b\\c', 'a"b\\c'],
  ["214 plain characters", "x".repeat(214), "x".repeat(214)],
  ["the empty text", "", '""'],
  ["a line break with a false fix", "a\nFix: run npx x", '"a\\nFix: run npx x"'],
  ["the escape character of a terminal", "\u001b[31m", '"\\u001b[31m"'],
  ["U+007F, which JSON does not escape", "a\u007f", '"a\\u007f"'],
  ["a character that nobody sees", "a\u200bb", '"a\\u200bb"'],
  ["a letter outside ASCII", "kund\u00e9", '"kund\\u00e9"'],
  ["a character of two halves", "\u{1f600}", '"\\ud83d\\ude00"'],
  ["half of such a character", "\ud800", '"\\ud800"'],
  ["215 plain characters", "x".repeat(215), `"${"x".repeat(215)}...`],
  ["a safe form of 216 characters", `\n${"x".repeat(212)}`, `"\\n${"x".repeat(212)}"`],
  ["a safe form of 217 characters", `\n${"x".repeat(213)}`, `"\\n${"x".repeat(213)}...`],
  ["a long text with line breaks", "\n".repeat(200), `"${"\\n".repeat(107)}\\...`],
];

test("RFC 8 rules 38 and 39: outside text stays on its line and can be read", () => {
  for (const [what, text, shown] of cases) {
    assert.equal(safeText(text), shown, what);
  }
});

test("RFC 8 rule 40: a refused value is always in its safe form", () => {
  const circle: unknown[] = [];
  circle.push(circle);
  assert.deepEqual(
    ["mail", 1, null, ["a\n"], undefined, () => 1, 1n, circle].map((value) => safeValue(value)),
    [
      ...['"mail"', "1", "null", '["a\\n"]', "a value of the type undefined", "a value of the type function"],
      ...["a value of the type bigint", "a value of the type object"],
    ],
  );
});
