import assert from "node:assert/strict";
import { test } from "node:test";
import { type JsonRead, readJson } from "@unpublished/contracts";

const read = (text: string, maximumDepth = 20) => readJson(new TextEncoder().encode(text), maximumDepth);
const readValue = (text: string, maximumDepth = 20) => readJson(new TextEncoder().encode(text), maximumDepth, "value");
const syntax = (line: number, column: number): JsonRead => ({ ok: false, reason: "syntax", line, column });

test("RFC 9 rule 13: a name that stands more than once in an object is reported once, with its place", () => {
  assert.deepEqual(read('{"b": {"x": 1, "\\u0078": 2}, "a": 1, "c": [{"y": 1, "y": 1, "y": 1}], "a": 2}'), {
    ok: true,
    value: { b: { x: 2 }, a: 2, c: [{ y: 1 }] },
    places: [
      [],
      ["b"],
      ["b", "x"],
      ["b", "x"],
      ["a"],
      ["c"],
      ["c", 0],
      ["c", 0, "y"],
      ["c", 0, "y"],
      ["c", 0, "y"],
      ["a"],
    ],
    repeated: [["b", "x"], ["c", 0, "y"], ["a"]],
    repeatedAt: [
      { line: 1, column: 16 },
      { line: 1, column: 53 },
      { line: 1, column: 71 },
    ],
  });
});

test("the same name in two objects is no repetition", () => {
  assert.deepEqual(read('[{"a": 1}, {"a": {"a": 1}}]'), {
    ok: true,
    value: [{ a: 1 }, { a: { a: 1 } }],
    places: [[], [0], [0, "a"], [1], [1, "a"], [1, "a", "a"]],
    repeated: [],
    repeatedAt: [],
  });
});

test("places are in the order of the text, also for names that look like numbers", () => {
  const result = read('{"2": 1, "1": 1, "b": 1, "a": 1, "A": 1}');
  assert.deepEqual(result.ok && result.places, [[], ["2"], ["1"], ["b"], ["a"], ["A"]]);
  assert.deepEqual(result.ok && result.repeated, []);
});

test("RFC 9 rule 3: one byte order mark is passed over, a second is not", () => {
  assert.deepEqual(read("\ufeff7"), { ok: true, value: 7, places: [[]], repeated: [], repeatedAt: [] });
  assert.deepEqual(read("\ufeff\ufeff7"), syntax(1, 1));
  assert.deepEqual(read("[1,\ufeff2]"), syntax(1, 4));
  assert.deepEqual(read("\ufeff[!"), syntax(1, 2));
});

test("RFC 9 rule 3 and RFC 13 rule 8: line and column of the first character that is not UTF-8", () => {
  const bytesOf = (text: string) => [...new TextEncoder().encode(text)];
  const cases: [bytes: number[], line: number, column: number][] = [
    [[0x22, 0xff, 0x22], 1, 2],
    [[0x22, 0xc3], 1, 2],
    [[0x22, 0xc3, 0x22], 1, 2],
    [[0xff, 0xfe, 0x37, 0x00], 1, 1],
    [[0x22, 0xed, 0xa0, 0x80, 0x22], 1, 2],
    [[...bytesOf('{\n"a": "'), 0xff, ...bytesOf('"}')], 2, 7],
    // The sign that stands for a wrong character can also be in a good text, and a mark at the start does not count.
    [[...bytesOf('\ufeff"\u00e9\ufffd'), 0xff, ...bytesOf('"\n'), 0xff], 1, 4],
  ];
  for (const [bytes, line, column] of cases) {
    assert.deepEqual(readJson(new Uint8Array(bytes), 20), { ok: false, reason: "encoding", line, column });
  }
});

const broken: [text: string, line: number, column: number][] = [
  ["", 1, 1],
  ["  ", 1, 3],
  ["\u00a07", 1, 1],
  ["tru", 1, 4],
  ['{"a": trux}', 1, 10],
  ["nul1", 1, 4],
  ["01", 1, 2],
  ["-", 1, 2],
  ["-a", 1, 2],
  ["1.", 1, 3],
  ["1.e3", 1, 3],
  ["1e+", 1, 4],
  [".5", 1, 1],
  ["1 2", 1, 3],
  ["'a'", 1, 1],
  ['"a', 1, 3],
  ['"a\nb"', 1, 3],
  ['"\\x"', 1, 3],
  ['"\\u00g0"', 1, 6],
  ['"\u{1f600}\u{1f600}" x', 1, 6],
  ["[1,]", 1, 4],
  ["[1 2]", 1, 4],
  ["[1}", 1, 3],
  ['{"a" 1}', 1, 6],
  ['{"a": 1,}', 1, 9],
  ["{a: 1}", 1, 2],
  ['{"a": 1', 1, 8],
  ["// a comment", 1, 1],
  ["{\n  \r\n  !", 3, 3],
];

test("RFC 9 rule 4: line and column of the first character with which it cannot be JSON any more", () => {
  for (const [text, line, column] of broken) {
    const { mistake: _, ...found } = read(text) as Extract<JsonRead, { ok: false }>;
    assert.deepEqual(found, syntax(line, column), JSON.stringify(text));
  }
});

test("a comment and a comma too many are named, each with its own place", () => {
  const cases: [text: string, what?: "comment" | "comma", line?: number, column?: number][] = [
    ["// a\n{}", "comment", 1, 1],
    ['{"a": 1 // b\n}', "comment", 1, 9],
    ['{"a": /* b */ 1}', "comment", 1, 7],
    ['{\n/* b */"a": 1}', "comment", 2, 1],
    ['{"a" /* b */: 1}', "comment", 1, 6],
    ["[1,\n  // b\n]", "comment", 2, 3],
    ["{} // a", "comment", 1, 4],
    ['{\n  "a": 1,\n}', "comma", 2, 9],
    ["[\n  1,\n\n]", "comma", 2, 4],
    ["[1,,2]", "comma", 1, 4],
    ["[,1]", "comma", 1, 2],
    ['{"a": 1, , "b": 2}', "comma", 1, 10],
    // Anything else is no such mistake, whatever stands around it.
    ["[1,}"],
    ['{"a": 1,]'],
    ['{"a": ,}'],
    ["{},"],
    [","],
    ["[1 / 2]"],
    ["[tru//]"],
    ["[1.//]"],
    ['["\\u//"]'],
    ['["a,\n]'],
    ['["\\u,,"]'],
    ["# a"],
  ];
  for (const [text, what, line, column] of cases) {
    const result = read(text);
    assert.deepEqual(result.ok || result.mistake, what && { what, line, column }, text);
  }
  assert.equal(read('{"a": "https://x", "b": ",}", "c": "/* d */", "e": ",]"}').ok, true);
});

test("RFC 9 rule 18: 20 levels are read, and the 21st is named", () => {
  const lists = (levels: number) => `${"[".repeat(levels)}${"]".repeat(levels)}`;
  const objects = (levels: number) => `${'{"a":'.repeat(levels)}1${"}".repeat(levels)}`;
  const depth = (column: number): JsonRead => ({ ok: false, reason: "depth", line: 1, column });
  for (const text of [lists(20), objects(20), `[${objects(19)}]`]) {
    assert.equal(read(text).ok, true, text);
  }
  assert.deepEqual(read(lists(21)), depth(21));
  assert.deepEqual(read(objects(21)), depth(101));
  assert.deepEqual(read(`[${objects(20)}]`), depth(97));
  assert.deepEqual(read(lists(200_000)), depth(21));
  assert.deepEqual(read("[".repeat(200_000)), depth(21));
});

test("a name that every JavaScript object has is a name like any other", () => {
  const result = read('{"__proto__": {"admin": true}, "constructor": 1}');
  assert.ok(result.ok);
  const value = result.value as object;
  assert.deepEqual(Object.keys(value), ["__proto__", "constructor"]);
  assert.equal(Object.getPrototypeOf(value), Object.prototype);
  assert.equal("admin" in {}, false);
  const twice = read('{"__proto__": 1, "constructor": 1, "constructor": 2, "__proto__": 2}');
  assert.deepEqual(twice.ok && twice.repeated, [["constructor"], ["__proto__"]]);
});

test("RFC 36 rule 11: who asks for the value alone gets the line and column of a repeated name, and never the name", () => {
  const cases: [text: string, value: unknown, repeatedAt: [line: number, column: number][]][] = [
    ['{"a":1,"\\u0061":2}', { a: 2 }, [[1, 8]]],
    [
      '{"é😀":1, "a":1,\r\n "é😀":2, "a":2, "a":3}',
      { "é😀": 2, a: 3 },
      [
        [2, 2],
        [2, 10],
      ],
    ],
    [
      '{"😀":{"b":1,"b":2},\r"c":[{"d":1,\n\n  "d":2}],"c":0}',
      { "😀": { b: 2 }, c: 0 },
      [
        [1, 13],
        [4, 3],
        [4, 11],
      ],
    ],
    ['\ufeff{"a":1,"a":2}', { a: 2 }, [[1, 8]]],
    ['[{"a":1},{"a":1}]', [{ a: 1 }, { a: 1 }], []],
  ];
  for (const [text, value, places] of cases) {
    const repeatedAt = places.map(([line, column]) => ({ line, column }));
    assert.deepEqual(readValue(text), { ok: true, value, repeatedAt }, text);
  }
});

/** The same numbers on every run, so that a failure can be repeated. */
function numbersFrom(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

const pieces = [
  ...["{", "}", "[", "]", ",", ":", " ", "\n", '"', "\\", "-", "0", "1", ".", "e", "+", "true", "null", '"a"', '"b":'],
  ...['"\\u0061"', "1e999", "-0", "1.50", "\u00e9", "\t", '"\\ud800"', '"__proto__":', "[]", "{}", '{"a":1}'],
];

function generate(next: (below: number) => number, levels: number): string {
  const kind = next(levels > 0 ? 6 : 4);
  const many = Array.from({ length: kind < 4 ? 0 : next(4) }, () => generate(next, levels - 1));
  if (kind === 4) {
    return `[ ${many.join(" ,")}]`;
  }
  if (kind === 5) {
    return `{${many.map((value, index) => `"${["a", "\\n", "2", "__proto__"][index]}" :\n${value}`).join(",")} }`;
  }
  return ["-12.5e-1", '"\\u00e9\\\\\u{1f600}"', "false", "9007199254740993"][kind] ?? "";
}

test("generated text is read and refused exactly as JSON.parse does", () => {
  const seed = 45;
  const next = numbersFrom(seed);
  let [accepted, refused] = [0, 0];
  for (let round = 0; round < 20_000; round++) {
    const whole = generate(next, 4);
    const at = next(whole.length + 1);
    const added = pieces[next(pieces.length + 5)] ?? "";
    const changed = whole.slice(0, at) + added + whole.slice(at + next(2));
    const text = round % 2 === 0 ? whole : changed.toWellFormed();
    let expected: unknown;
    try {
      expected = { value: JSON.parse(text) };
      accepted++;
    } catch {
      refused++;
    }
    const result = read(text);
    assert.deepEqual(result.ok ? { value: result.value } : undefined, expected, `seed ${seed}: ${text}`);
    const { ok, value, repeatedAt } = result.ok ? result : { ok: false };
    assert.deepEqual(readValue(text), ok ? { ok, value, repeatedAt } : result, `seed ${seed}: ${text}`);
  }
  assert.ok(accepted > 5_000 && refused > 5_000, `${accepted} read, ${refused} refused`);
});
