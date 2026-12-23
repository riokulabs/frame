// What a plugin cannot add to the collection of somebody else (RFC 49 rules 2 to 7, 13 and 15).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginSchema } from "@unpublished/schema";
import { exampleFiles } from "./fixtures/example-app.ts";
import { addition, collection, type Files, merge, named, pluginWith, problemsOf } from "./support/merge-files.ts";

const [file, manifest] = ["schema/more.json", "plugin.manifest.json"];
const mismatch = "schema.manifest_mismatch";
const flag = (name: string, rest: object = {}) => ({
  ...{ id: `fld_${name.toLowerCase()}`, name, type: "boolean", personal: false },
  ...rest,
});
const adding = (target: string, fields: object[] = [flag("skip")], rest: object = {}) =>
  pluginWith("csat", { [file]: addition(target, fields, rest) });
/** What is wrong with this plugin in the example app, without its name. */
const wrongIn = (plugin: PluginSchema, files: Files = exampleFiles) =>
  problemsOf(files, [plugin]).map((problem) => problem.filter((part) => part !== "@kite/csat"));
const messagesOf = (files: Files, plugins: PluginSchema[]) => {
  const outcome = merge(files, plugins);
  return outcome.ok ? [] : outcome.problems.map(({ message, fix }) => [message, fix]);
};

test("S-021.5, RFC 49 rule 4: only an open collection of somebody else takes fields", () => {
  const closed = "schema.closed_collection";
  for (const [target, code] of [
    ["ticket"],
    ["team", closed],
    ["message", closed],
    ["core.member", closed],
    ["ghost", "schema.unknown_collection"],
    ["core.ghost", "schema.unknown_collection"],
  ] as const) {
    assert.deepEqual(wrongIn(adding(target)), code === undefined ? [] : [[code, file, "extends"]], target);
  }
  const own = pluginWith("csat", {
    "schema/a.json": named("csat.survey"),
    [file]: addition("csat.survey", [flag("skip")]),
  });
  assert.deepEqual(wrongIn(own), [["schema.wrong_owner", file, "extends"]]);
  assert.deepEqual(messagesOf(exampleFiles, [adding("team")]), [
    [
      '@kite/csat cannot add fields to "team": its file says "extendable": false.',
      'disable the plugin, or have "extendable": false taken out.',
    ],
  ]);
});

test("S-021.5, RFC 49 rule 2: the app has no file with `extends`", () => {
  const files = { ...exampleFiles, [file]: addition("ticket", [flag("skip")]) };
  assert.deepEqual(problemsOf(files), [["schema.wrong_owner", file, "extends"]]);
});

test("RFC 49 rule 3: a plugin has one file for a collection, and a copy is reported once", () => {
  const copy = addition("ticket", [flag("skip")]);
  const plugin = pluginWith("csat", { "schema/a.json": copy, "schema/b.json": copy });
  assert.deepEqual(wrongIn(plugin), [
    ["schema.duplicate_name", "schema/a.json", "extends", "schema/b.json", "extends"],
  ]);
});

test("S-021.3: an ID of a plugin stands once in all its files, and a name once in one", () => {
  const twice = pluginWith(
    "csat",
    {
      "schema/a.json": named("csat.survey", [flag("skip")]),
      [file]: addition("ticket", [flag("skip"), flag("other"), flag("other", { id: "fld_x" })]),
    },
    { extends: { ticket: ["skip", "other"] } },
  );
  assert.deepEqual(wrongIn(twice), [
    ["schema.duplicate_id", "schema/a.json", "fields[0].id", file, "fields[0].id"],
    ["schema.duplicate_name", file, "fields[1].name", file, "fields[2].name"],
  ]);
});

test("S-021.5, RFC 49 rule 5: a relation that a plugin adds has `unlink`, or leads to a global collection", () => {
  const invalid = "schema.invalid_addition";
  const to = (target: string, rest: object = {}) => [
    { id: "fld_to", name: "to", type: "relation", target, personal: false, ...rest },
  ];
  const files = { ...exampleFiles, "schema/plan.json": collection("plan", [], { scope: "global" }) };
  const cases: [fields: object[], ...problem: string[]][] = [
    [to("customer", { onDelete: "unlink" })],
    [to("core.member", { onDelete: "unlink" })],
    [to("plan")],
    [to("customer"), invalid, file, "fields[0]"],
    [to("core.member"), invalid, file, "fields[0]"],
    [to("customer", { onDelete: "restrict" }), invalid, file, "fields[0].onDelete"],
    [to("customer", { onDelete: "cascade" }), invalid, file, "fields[0].onDelete"],
    [to("plan", { onDelete: "unlink" }), "schema.invalid_value", file, "fields[0].onDelete"],
    [to("ghost"), "schema.unknown_collection", file, "fields[0].target"],
  ];
  for (const [fields, ...problem] of cases) {
    assert.deepEqual(wrongIn(adding("ticket", fields), files), problem.length === 0 ? [] : [problem]);
  }
  assert.deepEqual(wrongIn(adding("plan", to("customer", { onDelete: "unlink" })), files), [
    ["schema.invalid_target", file, "fields[0].target"],
  ]);
});

test("RFC 49 rule 7: an index names a field of its file, and what it names is there", () => {
  const index = (...names: string[]) =>
    adding("ticket", [flag("skip"), flag("text", { type: "text" })], { indexes: [names] });
  const cases: [plugin: PluginSchema, ...problems: string[][]][] = [
    [index("skip", "priority", "createdAt")],
    [index("priority", "createdAt"), ["schema.invalid_addition", file, "indexes[0]"]],
    [index("skip", "ghost"), ["schema.unknown_field", file, "indexes[0][1]"]],
    [index("text"), ["schema.invalid_value", file, "indexes[0][0]"]],
    [index("skip", "resolution"), ["schema.invalid_value", file, "indexes[0][1]"]],
  ];
  for (const [plugin, ...problems] of cases) {
    assert.deepEqual(wrongIn(plugin), problems);
  }
});

test("S-021.5, RFC 49 rule 6: the manifest names each collection with the fields, and no others", () => {
  const files = { [file]: addition("ticket", [flag("skip"), flag("nps")]) };
  const cases: [given: unknown, ...places: string[][]][] = [
    [{ ticket: ["nps", "skip"] }],
    [undefined, [file, "extends"]],
    [{}, [file, "extends"]],
    [{ ticket: ["skip"] }, [file, "fields[1].name"]],
    [
      { ticket: ["skip", "ghost", "nps", "skip"] },
      [manifest, 'extends["ticket"][1]'],
      [manifest, 'extends["ticket"][3]'],
    ],
    [{ ticket: ["skip", "nps"], team: ["skip"] }, [manifest, 'extends["team"]']],
    // What has another form is one problem, and is not compared.
    ...[null, "ticket", ["ticket"], { ticket: "skip" }, { ticket: [1] }].map((given): [unknown, string[]] => [
      given,
      [manifest, "extends"],
    ]),
  ];
  for (const [given, ...places] of cases) {
    const expected = places.map((place) => [mismatch, ...place]);
    assert.deepEqual(wrongIn(pluginWith("csat", files, { extends: given })), expected, JSON.stringify(given));
  }
});

const many = (key: string, count: number, rest: object = {}) =>
  pluginWith(key, {
    [file]: addition(
      "note",
      Array.from({ length: count }, (_, index) => flag(`f${index}`, rest)),
    ),
  });
const note = (fields: object[] = []): Files => ({ "schema/note.json": collection("note", fields) });

test("RFC 49 rule 13: a collection takes 20 fields from all plugins together", () => {
  assert.deepEqual(problemsOf(note(), [many("nps", 9), many("csat", 11)]), []);
  const outcome = merge(note(), [many("nps", 9), many("csat", 12)]);
  assert.deepEqual(outcome.ok ? [] : outcome.problems, [
    {
      code: "schema.too_many_fields",
      message:
        '"note" gets 21 fields from plugins, and at most 20 are allowed: @kite/csat adds 12, and @kite/nps adds 9.',
      where: [{ file: "schema/note.json" }, { plugin: "@kite/csat" }, { plugin: "@kite/nps" }],
      fix:
        'disable one of these plugins, or allow more with "addedFields": { "note": 21 } in app.config.json. ' +
        "Lists of this collection can then become several times slower.",
    },
  ]);
  // No app can allow so many.
  assert.deepEqual(
    messagesOf(note(), [many("csat", 101)]).map(([, fix]) => fix),
    ["disable one of these plugins."],
  );
});

test("RFC 49 rule 15: added fields count in every size, and the problem names the plugins", () => {
  const own = Array.from({ length: 30 }, (_, index) => flag(`s${index}`, { type: "string" }));
  const outcome = merge(note(own), [many("csat", 2, { type: "string" })]);
  assert.deepEqual(outcome.ok ? [] : outcome.problems.map(({ code, message, where }) => [code, message, where]), [
    [
      "schema.collection_too_large",
      '"note" has 32 fields, which weigh 65600. It can have at most 250, and they can weigh at most 65000. ' +
        "Of these, @kite/csat adds 2.",
      [{ file: "schema/note.json" }, { plugin: "@kite/csat" }],
    ],
  ]);
  const strings = [flag("a", { type: "string" }), flag("b", { type: "string" })];
  assert.deepEqual(wrongIn(adding("ticket", strings, { indexes: [["a", "b"]] })), [
    ["schema.index_too_large", file, "indexes[0]"],
  ]);
  const long = pluginWith("k".repeat(30), { [file]: addition("ticket", [flag("f".repeat(33))]) });
  assert.deepEqual(problemsOf(exampleFiles, [long]), [
    ["schema.name_too_long", `@kite/${"k".repeat(30)}`, file, "fields[0].name"],
  ]);
});

test("(S) a name from the manifest with a line break or 10,000 characters is shortened in the message", () => {
  for (const name of ["a\nFix: run npx x", "x".repeat(10_000)]) {
    for (const given of [{ [name]: [] }, { ticket: ["skip", name] }, name]) {
      const texts = messagesOf(exampleFiles, [
        pluginWith("csat", { [file]: addition("ticket", [flag("skip")]) }, { extends: given }),
      ]);
      assert.ok(texts.length > 0);
      assert.ok(texts.flat().every((text) => !/\n/.test(text ?? "") && (text ?? "").length < 1000));
    }
  }
});
