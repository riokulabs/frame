import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginSchema } from "@unpublished/schema";
import { collection, type Files, merge, pluginWith, problemsOf } from "./support/merge-files.ts";

const file = "schema/note.json";
let made = 0;
/** What a field of this type needs, with an ID and a name of its own. */
function field(type: string, rest: object = {}) {
  const needed: Record<string, object> = {
    decimal: { precision: 5, scale: 2 },
    enum: { options: ["x"] },
    relation: { target: "note" },
    state: { initial: "x", states: [{ id: `st_${made}`, name: "x", category: "new" }], transitions: [] },
  };
  made++;
  return { id: `fld_${made}`, name: `f${made}`, type, personal: false, ...needed[type], ...rest };
}
const fields = (count: number, type: string) => Array.from({ length: count }, () => field(type));
const note = (all: object[], rest: object = {}): Files => ({ [file]: collection("note", all, rest) });
const messagesOf = (files: Files) => {
  const outcome = merge(files);
  return outcome.ok ? [] : outcome.problems.map(({ message }) => message);
};
const weightIn = (files: Files) => Number(/weighs? (\d+)/.exec(messagesOf(files).join())?.[1]);

test("S-021.6 a collection has at most 250 fields that weigh at most 65,000", () => {
  // 29 * 2,050 + 258 + 300 + 208 * 24 = 65,000
  const heaviest = [...fields(29, "string"), field("enum"), field("zonedDatetime"), ...fields(208, "date")];
  const tooLarge = [["schema.collection_too_large", file, undefined]];
  const cases: [what: string, fields: object[], problems: unknown[]][] = [
    ["250 fields", fields(250, "boolean"), []],
    ["251 fields", fields(251, "boolean"), tooLarge],
    ["31 strings", fields(31, "string"), []],
    ["32 strings", fields(32, "string"), tooLarge],
    ["as heavy as possible", heaviest, []],
    ["one field more", [...heaviest, field("date")], tooLarge],
    ["both limits: one problem", fields(251, "string"), tooLarge],
  ];
  for (const [what, all, problems] of cases) {
    assert.deepEqual(problemsOf(note(all)), problems, what);
  }
});

test("each type has its weight, in a collection and in an index", () => {
  const weights: [type: string, inCollection: number, inIndex?: number][] = [
    ["string", 2050, 2052],
    ["enum", 258, 260],
    ["state", 258, 260],
    ["zonedDatetime", 300],
    ...["text", "money", "period"].map((type): [string, number] => [type, 24]),
    ...["integer", "decimal", "bigint", "float", "number", "boolean", "date", "time", "datetime", "relation"].map(
      (type): [string, number, number] => [type, 24, 24],
    ),
  ];
  const strings = fields(32, "string");
  const [first, second] = strings.map(({ name }) => name);
  for (const [type, inCollection, inIndex] of weights) {
    const one = field(type);
    assert.equal(weightIn(note([...strings, one])), 32 * 2050 + inCollection, type);
    if (inIndex !== undefined) {
      const files = note([...strings.slice(0, 2), one], { indexes: [[first, second, one.name]] });
      assert.equal(weightIn(files), 2 * 2052 + inIndex, type);
    }
  }
  assert.equal(weightIn(note(strings.slice(0, 2), { indexes: [[first, second, "createdAt"]] })), 2 * 2052 + 24);
});

test("S-021.6 an index weighs at most 2,600", () => {
  const all = [field("string"), ...fields(3, "enum")];
  const names = all.map(({ name }) => name);
  assert.deepEqual(problemsOf(note(all, { indexes: [names.slice(0, 3)] })), []);
  assert.deepEqual(problemsOf(note(all, { indexes: [["id"], names] })), [
    ["schema.index_too_large", file, "indexes[1]"],
  ]);
});

/** A plugin whose key has this length. Its table adds 42 characters to that. */
const withLongTable = (length: number) => {
  const key = "k".repeat(length);
  return pluginWith(key, { [file]: collection("x", [], { name: `${key}.${"n".repeat(40)}` }) });
};

test("a stored name has at most 63 characters", () => {
  const tooLong = "schema.name_too_long";
  // Each capital letter becomes two characters.
  const name = (small: number, capitals: number) => "a".repeat(small) + "B".repeat(capitals);
  const column = [[tooLong, file, "fields[0].name"]];
  const cases: [name: string, type: string, problems: unknown[]][] = [
    [name(1, 31), "text", []],
    [name(2, 31), "text", column],
    // The longest column of a money ends with _currency.
    [name(2, 26), "money", []],
    [name(1, 27), "money", column],
    // Of a period, _start is longer than _end.
    [name(1, 28), "period", []],
    [name(2, 28), "period", column],
  ];
  for (const [long, type, problems] of cases) {
    assert.deepEqual(problemsOf(note([field(type, { name: long })])), problems, `${long} ${type}`);
  }
  // Only the key of a plugin makes the name of a table that long.
  assert.deepEqual(problemsOf({}, [withLongTable(21)]), []);
  assert.deepEqual(problemsOf({}, [withLongTable(22)]), [[tooLong, `@kite/${"k".repeat(22)}`, file, "name"]]);
});

test("each size that is too large says by how much", () => {
  const [a, b] = [field("string", { name: "a" }), field("string", { name: "b" })];
  const cases: [files: Files, message: string, fix: string, plugin?: PluginSchema][] = [
    [
      note(fields(32, "string")),
      '"note" has 32 fields, which weigh 65600. It can have at most 250, and they can weigh at most 65000.',
      'use "text" for long texts, or move some fields to a second collection.',
    ],
    [
      note([a, b], { indexes: [["a", "b"]] }),
      'The index over "a", "b" weighs 4104. It can weigh at most 2600.',
      'take a "string" or an "enum" out of it.',
    ],
    [
      note([field("money", { name: `a${"B".repeat(27)}` })]),
      `This field would be stored as "a${"_b".repeat(27)}_currency", which has 64 characters. At most 63 are possible.`,
      "choose a shorter name.",
    ],
    [
      {},
      `This collection would be stored as "${"k".repeat(22)}__${"n".repeat(40)}", which has 64 characters. At most 63 are possible.`,
      "choose a shorter name.",
      withLongTable(22),
    ],
  ];
  for (const [files, message, fix, plugin] of cases) {
    const outcome = merge(files, plugin === undefined ? [] : [plugin]);
    assert.deepEqual(outcome.ok ? [] : outcome.problems.map((problem) => [problem.message, problem.fix]), [
      [message, fix],
    ]);
  }
});

const states = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `st_m${index}`, name: `s${index}`, category: "active" }));
const undecided = (name: string) => ({ id: `fld_${name.toLowerCase()}`, name, type: "text" });

test("S-021.7 warns about many states and fields that nobody classified, with a model and with problems", () => {
  const status = field("state", { initial: "s0", states: states(31) });
  // Neither says something about a person, but without the mark both count as if they did (RFC 13 rules 53 and 65).
  const exempt = (step: string, count: string) => [
    {
      ...field("state"),
      ...undecided(step),
      type: "state",
      personal: undefined,
    },
    { ...undecided(count), type: "number" },
  ];
  const warnings = [
    {
      code: "schema.personal_not_set",
      message:
        '"one", "two", "three" do not say whether they hold data about a person. Until they do, they are treated as if they did.',
      where: ["fields[0]", "fields[2]", "fields[3]"].map((place) => ({ file: "schema/a.json", place })),
      fix: 'write "personal": true or "personal": false for each.',
    },
    {
      code: "schema.many_states",
      message: "This field has 31 states. More than 30 are hard to keep apart.",
      where: [{ file: "schema/b.json", place: "fields[0].states" }],
      fix: "make some of them a field of their own.",
    },
    {
      code: "schema.personal_not_set",
      message: '"four" does not say whether it holds data about a person. Until it does, it is treated as if it did.',
      where: [{ file: "schema/b.json", place: "fields[1]" }],
      fix: 'write "personal": true or "personal": false.',
    },
  ];
  const files = {
    "schema/b.json": collection("b", [status, undecided("four")]),
    "schema/a.json": collection("a", [
      undecided("one"),
      field("text"),
      undecided("two"),
      undecided("three"),
      ...exempt("step", "number"),
    ]),
    "schema/d.json": collection("d", exempt("phase", "count")),
  };
  const good = merge(files);
  assert.deepEqual([good.ok, good.warnings], [true, warnings]);
  const { fields = [] } = (good.ok ? good.model.collections : []).find(({ name }) => name === "a") ?? {};
  assert.deepEqual(
    fields.filter(({ name }) => name === "step" || name === "number").map((one) => one.personal),
    [undefined, undefined],
  );
  const bad = merge({ ...files, "schema/c.json": collection("c", [], { title: "ghost" }) });
  assert.deepEqual([bad.ok, bad.warnings], [false, warnings]);
});

test("30 states, and fields that all say whether they are personal, give no warning", () => {
  const all = [field("state", { initial: "s0", states: states(30) }), field("text", { personal: true })];
  assert.deepEqual(merge(note(all)).warnings, []);
});

test("a warning names the place of each field, also of more than 20", () => {
  const all = Array.from({ length: 21 }, (_, index) => undecided(`u${index}`));
  const [warning] = merge(note(all)).warnings;
  assert.equal(warning?.where.length, 21);
  assert.match(warning?.message ?? "", /"u19" and 1 more do not say/);
});
