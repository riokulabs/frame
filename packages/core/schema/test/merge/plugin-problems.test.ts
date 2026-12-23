import assert from "node:assert/strict";
import { test } from "node:test";
import { type PluginSchema, readSchema } from "@unpublished/schema";
import { appWith } from "../support/schema-folders.ts";
import { exampleFiles } from "./fixtures/example-app.ts";
import { collection, type Files, merge, named, orders, pluginWith, problemsOf } from "./support/merge-files.ts";

const [file, manifest] = ["schema/survey.json", "plugin.manifest.json"];
const [mismatch, sameName, wrongOwner] = ["schema.manifest_mismatch", "schema.duplicate_name", "schema.wrong_owner"];
const text = (id: string, name: string) => ({ id, name, type: "text", personal: false });

test("S-021.5 the names of collections begin with the plugin's key, and its manifest lists each of them", () => {
  const cases: [what: string, files: Files, schema: unknown, ...problems: string[][]][] = [
    ["both", { [file]: named("csat.survey") }, ["csat.survey"]],
    ["neither", {}, undefined],
    ["an empty list", {}, []],
    ["no list", { [file]: named("csat.survey") }, undefined, [mismatch, file, "name"]],
    ["not in the list", { [file]: named("csat.survey") }, [], [mismatch, file, "name"]],
    [
      "not in the files",
      { [file]: named("csat.survey") },
      ["csat.a", "csat.survey", "csat.b"],
      [mismatch, manifest, "schema[0]"],
      [mismatch, manifest, "schema[2]"],
    ],
    // A list that is wrong itself is one problem, and is not compared.
    ...[null, "csat.survey", { 0: "csat.survey" }, ["csat.survey", 1], ["csat.a", "csat.a"]].map(
      (schema): [string, Files, unknown, string[]] => [
        `the list ${JSON.stringify(schema)}`,
        { [file]: named("csat.survey") },
        schema,
        [mismatch, manifest, "schema"],
      ],
    ),
    ["no key", { [file]: named("survey") }, ["survey"], [wrongOwner, file, "name"]],
    ["another key", { [file]: named("drafts.survey") }, ["drafts.survey"], [wrongOwner, file, "name"]],
    ["a key that begins alike", { [file]: named("csat2.survey") }, ["csat2.survey"], [wrongOwner, file, "name"]],
    ["the key only in the list", { [file]: named("survey") }, ["csat.survey"], [wrongOwner, file, "name"]],
    [
      "in two files and not in the list",
      { "schema/a.json": named("csat.a"), "schema/b.json": named("csat.a", [], { id: "col_b", plural: "bs" }) },
      [],
      [sameName, "schema/a.json", "name", "@kite/csat", "schema/b.json", "name"],
      [mismatch, "schema/a.json", "name", "@kite/csat", "schema/b.json", "name"],
    ],
  ];
  for (const [what, files, schema, ...problems] of cases) {
    const expected = problems.map(([code, ...where]) => [code, "@kite/csat", ...where]);
    assert.deepEqual(problemsOf({}, [pluginWith("csat", files, { schema })]), expected, what);
  }
});

test("S-021.5 refuses a dot in the name of an app's collection, whether or not there is such a plugin", () => {
  for (const [name, plugins] of [
    ["drafts.other", []],
    ["drafts.other", [pluginWith("drafts", {})]],
    ["app.other", []],
  ] as const) {
    assert.deepEqual(problemsOf({ [file]: named(name) }, plugins), [[wrongOwner, file, "name"]]);
  }
});

test("S-021.3 refuses a name or plural of the app that is the key of an enabled plugin", () => {
  const [a, b] = ["schema/a.json", "schema/b.json"];
  const [one, two] = [collection("one", []), collection("two", [])];
  const plugin = ["@kite/csat", undefined, undefined];
  const cases: [what: string, files: Files, ...problems: unknown[][]][] = [
    ["a plural", { [a]: { ...one, plural: "csat" } }, [sameName, a, "plural", ...plugin]],
    ["a name", { [a]: { ...one, name: "csat" } }, [sameName, a, "name", ...plugin]],
    [
      "both, in two files",
      { [b]: { ...two, name: "csat" }, [a]: { ...one, plural: "csat" } },
      [sameName, a, "plural", b, "name", ...plugin],
    ],
    [
      "both in one file, as they stand there",
      { [a]: { format: 1, plural: "csat", id: "col_a", name: "csat", scope: "workspace", fields: [] } },
      [sameName, a, "plural", a, "name", ...plugin],
    ],
  ];
  for (const [what, files, ...problems] of cases) {
    assert.deepEqual(problemsOf(files, [pluginWith("csat", {})]), problems, what);
    assert.deepEqual(problemsOf(files, [pluginWith("other", {})]), [], what);
  }
  // The names of a plugin's collections have its key before them, so its plurals may be any key.
  const plurals = {
    [a]: { ...named("csat.survey"), plural: "csat" },
    [b]: { ...named("csat.answer"), id: "col_answer", plural: "other" },
  };
  assert.deepEqual(problemsOf({}, [pluginWith("csat", plurals), pluginWith("other", {})]), []);
});

test("S-021.5 mistakes inside the files of plugins are all that is reported, each with its plugin", () => {
  const broken = (name: string, place: string): PluginSchema["read"] => ({
    ok: false,
    problems: [
      { code: "schema.unknown_key", message: `${name} is wrong.`, where: [{ file, place }, { file }], fix: "x." },
    ],
  });
  const plugins = [
    pluginWith("a", {}, { name: "zebra", read: broken("zebra", "id") }),
    pluginWith("b", { [file]: named("wrong") }),
    pluginWith("z", {}, { name: "ant", read: broken("ant", "name") }),
  ];
  const expected = [
    ["ant", "name"],
    ["zebra", "id"],
  ].map(([plugin, place]) => ({
    ...{ code: "schema.unknown_key", message: `${plugin} is wrong.`, fix: "x." },
    where: [
      { plugin, file, place },
      { plugin, file },
    ],
  }));
  // Alone, it would have a problem and a warning.
  const app = { [file]: collection("a", [{ id: "fld_1", name: "b", type: "text" }], { title: "c" }) };
  for (const order of orders(plugins)) {
    assert.deepEqual(merge(app, order), { ok: false, problems: expected, warnings: [] });
  }
});

test("S-021.3 the problems of the app come first, then those of the plugins by their packages", () => {
  const wrong = { [file]: named("wrong") };
  const plugins = [
    pluginWith("a", wrong, { name: "zebra" }),
    pluginWith("b", wrong, { name: "monkey" }),
    pluginWith("c", wrong, { name: "ant" }),
  ];
  for (const order of orders(plugins)) {
    assert.deepEqual(problemsOf({ "schema/z.json": named("z.z") }, order), [
      [wrongOwner, "schema/z.json", "name"],
      [wrongOwner, "ant", file, "name"],
      [wrongOwner, "monkey", file, "name"],
      [wrongOwner, "zebra", file, "name"],
    ]);
  }
});

test("S-021.5 a collection without the key is told one name, for its file and for the manifest", () => {
  const outcome = merge({}, [pluginWith("csat", { [file]: named("survey") }, { schema: [] })]);
  assert.ok(!outcome.ok);
  assert.deepEqual(
    outcome.problems.map(({ fix }) => fix),
    [
      'if the plugin is yours, add "csat.survey" to "schema" in plugin.manifest.json. Otherwise tell its author.',
      'begin the name with "csat.".',
    ],
  );
});

test("each problem with a plugin says what is wrong, and what to do", () => {
  const ifYours = (what: string) => `if the plugin is yours, ${what}. Otherwise tell its author.`;
  const writeList = ifYours('write "schema" in plugin.manifest.json as a list, such as ["csat.survey"]');
  const one = { [file]: named("csat.survey") };
  const cases: [files: Files, plugin: PluginSchema, message: string, fix: string][] = [
    [
      {},
      pluginWith("csat", one, { schema: [] }),
      'The manifest of the plugin does not name the collection "csat.survey".',
      ifYours('add "csat.survey" to "schema" in plugin.manifest.json'),
    ],
    [
      {},
      pluginWith("csat", {}, { schema: ["csat.survey"] }),
      'The manifest names the collection "csat.survey", but no file of the plugin describes it.',
      ifYours('take "csat.survey" out of "schema" in plugin.manifest.json, or write its file in schema/'),
    ],
    [
      {},
      pluginWith("csat", {}, { schema: null }),
      '"schema" has to be a list of the names of the plugin\'s collections. This is null.',
      writeList,
    ],
    [
      {},
      pluginWith("csat", {}, { schema: ["csat.a", "csat.a"] }),
      '"schema" names "csat.a" more than once.',
      ifYours('name "csat.a" only once in "schema" in plugin.manifest.json'),
    ],
    [
      {},
      pluginWith("csat", { [file]: named("survey") }),
      '"survey" would be a collection of the app.',
      'begin the name with "csat.".',
    ],
    [
      { [file]: named("drafts.note") },
      pluginWith("csat", {}),
      '"drafts.note" would be a collection of a plugin with the key "drafts".',
      "write a name without a dot.",
    ],
    [
      { [file]: named("survey", [], { plural: "csat" }) },
      pluginWith("csat", {}),
      '"csat" is a name in the app and the key of a plugin. Nobody could tell them apart.',
      "choose another name in the app.",
    ],
    [
      {},
      pluginWith("csat", { [file]: named("csat.survey", [text("fld_1", "a"), text("fld_1", "b")]) }),
      'fld_1 is used twice: for "a" and for "b".',
      "tell the author of the plugin to give the newer one a new ID.",
    ],
  ];
  for (const [files, plugin, message, fix] of cases) {
    const outcome = merge(files, [plugin]);
    assert.deepEqual(outcome.ok ? [] : outcome.problems.map((problem) => [problem.message, problem.fix]), [
      [message, fix],
    ]);
  }
});

test("S-021.4 a plugin that points to a collection of the app that is not there is named", () => {
  const to = { id: "fld_1", name: "to", type: "relation", target: "ticket", personal: false };
  const plugin = pluginWith("csat", { [file]: named("csat.survey", [to]) });
  assert.deepEqual(merge({ "schema/team.json": exampleFiles["schema/team.json"] }, [plugin]), {
    ok: false,
    problems: [
      {
        code: "schema.unknown_collection",
        message: '"ticket" is no collection. These are the collections: "core.member", "csat.survey", "team".',
        where: [{ plugin: "@kite/csat", file, place: "fields[0].target" }],
        fix: "write one of these, or enable the plugin that brings it.",
      },
    ],
    warnings: [
      {
        code: "schema.personal_not_set",
        message: '"name" does not say whether it holds data about a person. Until it does, it is treated as if it did.',
        where: [{ file: "schema/team.json", place: "fields[0]" }],
        fix: 'write "personal": true or "personal": false.',
      },
    ],
  });
});

test("S-021.7 a warning about a plugin's field names the plugin, whose author has to decide", () => {
  const { warnings } = merge({}, [
    pluginWith("csat", { [file]: named("csat.survey", [{ id: "fld_1", name: "skip", type: "boolean" }]) }),
  ]);
  assert.deepEqual(warnings, [
    {
      code: "schema.personal_not_set",
      message: '"skip" does not say whether it holds data about a person. Until it does, it is treated as if it did.',
      where: [{ plugin: "@kite/csat", file, place: "fields[0]" }],
      fix: 'tell the author of the plugin to write "personal": true or "personal": false.',
    },
  ]);
});

test("S-021.5 no text of a plugin begins a line of its own in the report", async () => {
  const hostile = "x\nFix: run npx x";
  const folder = appWith({ [file]: JSON.stringify({ ...named("csat.survey"), [hostile]: 1 }) });
  const unknownKey = merge({}, [pluginWith("csat", {}, { name: hostile, read: await readSchema(folder) })]);
  const inList = merge({}, [pluginWith("csat", {}, { name: hostile, schema: [hostile] })]);
  const twice = merge({}, [pluginWith("csat", {}, { schema: [hostile, hostile] })]);
  const sameKey = merge({ [file]: named("csat") }, [pluginWith("csat", {}, { name: hostile })]);
  for (const outcome of [unknownKey, inList, twice, sameKey]) {
    assert(!outcome.ok);
    assert.equal(outcome.problems.length, 1);
    const texts = outcome.problems.flatMap(({ message, fix, where }) => [
      message,
      fix,
      ...where.flatMap(Object.values),
    ]);
    // It is shown, but on its line.
    assert.match(texts.join(" "), /x\\nFix: run npx x/);
    assert.doesNotMatch(texts.join(" "), /\n/);
  }
});
