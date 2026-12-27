// A model from a file (RFC 13 rules 74 to 76).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Collection, checkModel, type Model } from "@unpublished/schema";
import { exampleModel } from "../merge/fixtures/example-app.ts";
import { collection, modelOf, named, pluginWith } from "../merge/support/merge-files.ts";
import { drafts, type Loose, model, note, plan, refusalsOf, task } from "./support/small-model.ts";

const invalid = "schema.invalid_value";
const text = { id: "fld_body", name: "body", type: "text" };

const isFrozen = (value: unknown): boolean =>
  typeof value !== "object" || value === null || (Object.isFrozen(value) && Object.values(value).every(isFrozen));

test("RFC 13 rule 74: a merged model and further collections come back equal and frozen, and as copies", () => {
  for (const [whole, further] of [
    [model, []],
    [exampleModel, []],
    [model, drafts],
    [modelOf({}), []],
    [modelOf({ "schema/a.json": collection("a", [{ id: "fld_n", name: "n", type: "integer" }]) }), []],
  ] satisfies [Model, readonly Collection[]][]) {
    const given = structuredClone({ whole, further });
    const outcome = checkModel(given.whole, given.further);
    assert.ok(outcome.ok, JSON.stringify(outcome));
    assert.deepEqual(outcome.model, whole);
    assert.deepEqual(outcome.further, further);
    assert.ok(isFrozen(outcome.model) && isFrozen(outcome.further));
    assert.ok(!Object.isFrozen(given.whole) && !Object.isFrozen(given.further));
  }
});

test("RFC 13 rule 74: whatever is no model at all is refused", () => {
  const missing = "schema.missing_key";
  for (const value of [undefined, null, 1, "a", [], new Date(), () => 1]) {
    const outcome = checkModel(value, []);
    assert.deepEqual(!outcome.ok && outcome.problems.map(({ code, where }) => [code, where]), [[invalid, [{}]]]);
    assert.ok(!checkModel(model, value).ok || Array.isArray(value));
  }
  const without = checkModel({}, []);
  assert.deepEqual(!without.ok && without.problems.map(({ code, where }) => [code, where]), [[missing, [{}]]]);
  const problems: [change: (model: Loose) => void, ...expected: unknown[]][] = [
    [(m) => (m.format = 2), "schema.unsupported_format", "format"],
    [(m) => delete m.format, missing, undefined],
    [(m) => (m.collections = {}), invalid, "collections"],
    [(m) => (m.collections[3] = null), invalid, task],
    [(m) => (m.x = 1), "schema.unknown_key", '["x"]'],
    [(m) => delete m.core, missing, undefined],
    [(m) => (m.core[0].name = "core.user"), invalid, "core[0].name"],
    [(m) => m.core.push(m.core[0]), invalid, "core"],
  ];
  for (const [change, ...expected] of problems) {
    assert.deepEqual(refusalsOf(change), [expected]);
  }
});

test("RFC 13 rule 74: no code in the value runs, and nothing but plain data is let in", () => {
  let ran = 0;
  const getter = { get: () => ++ran, enumerable: true };
  const deep: Loose = {};
  deep.a = deep;
  const place = `${note}.fields[1].name`;
  const refused = (value: unknown) => refusalsOf((m) => (m.collections[1].fields[1].name = value));
  for (const value of [
    new Date(),
    new Map(),
    () => 1,
    Symbol("a"),
    1n,
    undefined,
    Object.defineProperty({}, "a", getter),
  ]) {
    assert.deepEqual(refused(value), [["schema.invalid_value", place]]);
  }
  assert.equal(refused(deep).length, 1);
  assert.equal(refused(new Array(3)).length, 1);
  // Neither a getter in a list nor an iterator of its own.
  const lists = [Object.defineProperty([1], 0, getter), Object.assign([1], { [Symbol.iterator]: getter.get })];
  for (const list of lists) {
    assert.equal(refused(list).length, 1);
  }
  assert.equal(ran, 0);
});

/** The place of everything in this value. */
const placesIn = (value: Loose, place: (string | number)[] = []): (string | number)[][] => [
  place,
  ...(typeof value === "object" && value !== null
    ? Object.keys(value).flatMap((key) => placesIn(value[key], [...place, Array.isArray(value) ? Number(key) : key]))
    : []),
];

test("RFC 13 rule 74: whatever stands anywhere in a model, it is refused and nothing throws", () => {
  const strange = [null, "a", [], {}, { owner: "app", id: "col_x" }];
  for (const place of placesIn(model).slice(1)) {
    for (const value of [...strange, undefined]) {
      const changed = JSON.parse(JSON.stringify(model));
      const holder = place.slice(0, -1).reduce((inside, part) => inside[part], changed);
      const key = place.at(-1) ?? "";
      if (JSON.stringify(holder[key]) === JSON.stringify(value)) {
        continue;
      }
      if (value === undefined) {
        delete holder[key];
      } else {
        holder[key] = value;
      }
      const outcome = checkModel(changed, []);
      assert.ok(!outcome.ok && outcome.problems.length > 0, `${place.join(".")}: ${JSON.stringify(value)}`);
    }
  }
});

test("RFC 13 rule 75: a wrong hash is refused, and only when all else is right", () => {
  const wrong = `sha256:${"0".repeat(64)}`;
  assert.deepEqual(
    refusalsOf((m) => (m.hash = wrong)),
    [["schema.invalid_value", "hash"]],
  );
  assert.deepEqual(
    refusalsOf((m) => delete m.hash),
    [["schema.missing_key", undefined]],
  );
  // The old hash with another content.
  assert.deepEqual(
    refusalsOf((m) => (m.collections[1].fields[2].max = 6)),
    [["schema.invalid_value", "hash"]],
  );
});

test("RFC 13 rule 75: a field for files is refused in a model too, for as long as a file cannot have one", () => {
  const photos = { owner: "app", id: "fld_photos", name: "photos", type: "file", kinds: ["png"], required: false };
  const rest = { many: false, maxSize: 100, sizes: [], public: false };
  assert.deepEqual(
    refusalsOf((m) => m.collections[2].fields.push({ ...photos, ...rest })),
    [[invalid, `${plan}.fields[0].type`]],
  );
});

test("RFC 13 rule 75: a further collection may point to one that is gone, and one of the model never to a further one", () => {
  const gone = structuredClone(drafts) as Loose;
  gone[0].fields[0].target.id = "col_gone";
  assert.ok(checkModel(model, gone).ok);
  const { onDelete: _, ...relation } = gone[0].fields[0];
  gone[0].fields[0] = { ...relation, global: true };
  assert.ok(checkModel(model, gone).ok);

  const toFurther = (m: Loose) => {
    m.collections[3].fields[0].target = { owner: "drafts", id: "col_survey" };
  };
  assert.deepEqual(refusalsOf(toFurther, drafts), [["schema.unknown_collection", `${task}.fields[0].target`]]);
});

test("RFC 13 rule 75: a collection that is gone had an owner and an ID that could exist", () => {
  const right = { owner: "old-plugin2", id: "col_gone_2" };
  const wrong = [
    ...["", "Old", "old.plugin", "2old", "old plugin", "old\n", 'old"', "old\u0000", "__proto__"].map((owner) => ({
      owner,
    })),
    ...["", "gone", "col_", "fld_gone", "col_Gone", "col_gone\n", 'col_"gone"', "col_gone\u0000", "col_g`"].map(
      (id) => ({ id }),
    ),
    { id: `col_${"g".repeat(61)}` },
  ];
  const outcomeOf = (target: object) => {
    const further = structuredClone(drafts) as Loose;
    further[0].fields[0].target = { ...right, ...target };
    return checkModel(model, further);
  };
  assert.ok(outcomeOf({}).ok);
  assert.ok(outcomeOf({ id: `col_${"g".repeat(60)}` }).ok);
  for (const target of wrong) {
    const outcome = outcomeOf(target);
    const [problem, ...more] = outcome.ok ? [] : outcome.problems;
    assert.deepEqual([problem?.code, more], ["schema.unknown_collection", []], JSON.stringify(target));
    assert.doesNotMatch(problem?.message ?? "", /[\n\0]/);
  }
});

test("RFC 13 rules 75 and 76: further collections are checked as those of the model, with places in their list", () => {
  const refused = (change: (further: Loose) => void) => {
    const further = structuredClone(drafts);
    change(further);
    return refusalsOf(() => undefined, further);
  };
  assert.deepEqual(
    refused((f) => (f[1].fields[0].requird = 1)),
    [["schema.unknown_key", '[1].fields[0]["requird"]']],
  );
  // Its plugin is not enabled, so the app may use its key as a name.
  const app = modelOf({ "schema/draft.json": collection("draft", [], { plural: "drafts" }) });
  assert.ok(checkModel(app, drafts).ok);
  assert.deepEqual(
    refused((f) => f.reverse()),
    [[invalid, "[0]"]],
  );
  assert.deepEqual(
    refused((f) => (f[0].pointedAtBy = [])),
    [[invalid, "[0].pointedAtBy"]],
  );
  assert.deepEqual(
    refused((f) => f.push({ ...f[1], name: "drafts.other", plural: "others" })),
    [["schema.duplicate_id", "[1].id", "[2].id"]],
  );
  // One that is also in the model would hide what the other one holds.
  const own = modelOf({ "schema/task.json": collection("task", []) }, [
    pluginWith("drafts", {
      "schema/note.json": named("drafts.note", [
        text,
        { id: "fld_to", name: "to", type: "relation", target: "drafts.note", inverse: "from" },
      ]),
    }),
  ]);
  const twice = (changes: object) => {
    const outcome = checkModel(own, [{ ...own.collections[0], ...changes }]);
    return !outcome.ok && outcome.problems.map(({ code, where }) => [code, ...where.map(({ place }) => place)]);
  };
  const inBoth = (key: string) => [`collections[0].${key}`, `[0].${key}`];
  assert.deepEqual(twice({}), [["schema.duplicate_id", ...inBoth("id")]]);
  assert.deepEqual(twice({ name: "drafts.other", plural: "others" }), [["schema.duplicate_id", ...inBoth("id")]]);
  assert.deepEqual(twice({ id: "col_other", plural: "others", fields: [] }), [
    ["schema.duplicate_name", ...inBoth("name")],
  ]);
  assert.deepEqual(twice({ owner: "core", name: "core.note" }), [["schema.reserved_name", "[0].name"]]);
});
