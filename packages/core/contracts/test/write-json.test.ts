import assert from "node:assert/strict";
import { test } from "node:test";
import { readJson, writeJson } from "@unpublished/contracts";

const linesOf = (...lines: string[]) => `${lines.join("\n")}\n`;

test("RFC 15 rules 8 and 10: the layout of JSON.stringify with two spaces, and a line break at the end", () => {
  const value = { a: { list: [3, 1, [], {}, null], none: {} }, b: [true, false, "x"] };
  assert.equal(
    writeJson(value),
    linesOf(
      ...["{", '  "a": {', '    "list": [', "      3,", "      1,", "      [],", "      {},", "      null"],
      ...["    ],", '    "none": {}', "  },", '  "b": [', "    true,", "    false,", '    "x"', "  ]", "}"],
    ),
  );
  assert.equal(writeJson([]), "[]\n");
});

test("RFC 15 rule 9: names are sorted with <, and those of a map stay as they are", () => {
  const value = JSON.parse('{ "b": 1, "a": 2, "B": 3, "9": 4, "10": 5, "": 6, "__proto__": { "d": 7, "c": 8 } }');
  assert.equal(
    writeJson(value),
    linesOf(
      ...["{", '  "": 6,', '  "10": 5,', '  "9": 4,', '  "B": 3,', '  "__proto__": {', '    "c": 8,', '    "d": 7'],
      ...["  },", '  "a": 2,', '  "b": 1', "}"],
    ),
  );
  const inOrder = new Map<string, unknown>([
    ["b", 1],
    ["10", { d: 2, c: 3 }],
    ["9", new Map()],
  ]);
  assert.equal(
    writeJson(inOrder),
    linesOf("{", '  "b": 1,', '  "10": {', '    "c": 3,', '    "d": 2', "  },", '  "9": {}', "}"),
  );
});

test("RFC 15 rule 11: only the characters from space to ~ stand for themselves, in names too", () => {
  const cases: [text: string, written: string][] = [
    [" ~/", '" ~/"'],
    ['"\\', String.raw`"\"\\"`],
    ["\u0000\t\n\r\u001f\u007f", String.raw`"\u0000\u0009\u000a\u000d\u001f\u007f"`],
    ["\u00e9\u2028\u202e\ufeff", String.raw`"\u00e9\u2028\u202e\ufeff"`],
    ["\u{1f600}\ud800", String.raw`"\ud83d\ude00\ud800"`],
  ];
  for (const [text, written] of cases) {
    assert.equal(writeJson(text), `${written}\n`);
    assert.equal(writeJson({ [text]: 1 }), linesOf("{", `  ${written}: 1`, "}"));
  }
  const long = "\u00e9".repeat(10_000);
  assert.equal(writeJson(long), `"${"\\u00e9".repeat(10_000)}"\n`);
});

test("RFC 15 rule 12: a number is written as JavaScript writes it, and one that was too large stays too large", () => {
  assert.equal(
    writeJson(JSON.parse("[0.10, 1e21, -5, 1e400, -1e400]")),
    linesOf("[", "  0.1,", "  1e+21,", "  -5,", "  1e999,", "  -1e999", "]"),
  );
});

test("RFC 15 rules 8 to 12: what was written is read as the same again", () => {
  const value = JSON.parse('{ "__proto__": [1e400, "\\ud800\\n"], "10": { "\\u202e": null }, "9": [[], {}] }');
  const read = readJson(new TextEncoder().encode(writeJson(value)), 10);
  assert.ok(read.ok);
  assert.deepEqual(read.value, value);
});
