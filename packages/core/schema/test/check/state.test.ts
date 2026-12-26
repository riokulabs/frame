import assert from "node:assert/strict";
import { test } from "node:test";
import { readSchema } from "@unpublished/schema";
import { appWith, customer, onlyMessage, problemsIn } from "../support/schema-folders.ts";

type Entry = Record<string, unknown>;
const open = { id: "st_open", name: "open", category: "new" };
const closed = { id: "st_closed", name: "closed", category: "done", effects: ["locked", "archived"] };
const close = { action: "close", from: ["open"], to: "closed", require: ["name"], event: "closed" };
const status = {
  ...{ id: "fld_cu_sta", name: "status", type: "state", initial: "open" },
  ...{ states: [open, closed], transitions: [close] },
};
const phase = { ...status, id: "fld_cu_pha", name: "phase", transitions: [{ ...close, action: "finish" }] };

/** A collection whose fields 0, 1 and so on are these. The last one is a plain text. */
const file = (fields: Entry[], changes: object = {}) =>
  JSON.stringify({ ...customer, fields: [...fields, ...customer.fields], ...changes });
/** The problems, each as its code and its places. */
const check = async (text: string) =>
  (await problemsIn({ "schema/a.json": text })).map(([code, ...where]) => [code, ...where.map((at) => at[1])]);
const checkField = (changes: Entry) => check(file([{ ...status, ...changes }]));
const checkState = (changes: Entry) => checkField({ states: [{ ...open, ...changes }, closed] });
const checkTransition = (changes: Entry) => checkField({ transitions: [{ ...close, ...changes }] });

const [invalid, missing, unknownKey] = ["schema.invalid_value", "schema.missing_key", "schema.unknown_key"];
const [reserved, unknownState] = ["schema.reserved_name", "schema.unknown_state"];
const [sameState, sameAction] = ["schema.duplicate_state", "schema.duplicate_transition"];

test("S-020.4 accepts state fields that can work", async () => {
  const { effects: _, ...short } = closed;
  for (const fields of [
    [status],
    [status, phase],
    [{ ...status, personal: true }],
    [{ ...status, transitions: [] }],
    [{ ...status, states: [open, { ...short, effects: [] }] }],
    [{ ...status, transitions: [{ action: "close", from: ["open", "closed"], to: "closed", require: [] }] }],
  ]) {
    assert.deepEqual(await check(file(fields)), []);
  }
  // The same action in two collections.
  const other = file([status], { id: "col_other", name: "other", plural: "others" });
  assert.deepEqual(await problemsIn({ "schema/a.json": file([status]), "schema/b.json": other }), []);
});

const inJavaScript = [
  ...["constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "prototype", "toLocaleString"],
  ...["toString", "valueOf"],
];
const long = "n".repeat(40);
/** `initial` names the other state, so that only the name itself is wrong. */
const names: [what: string, check: (name: unknown) => Promise<unknown>, place: string, taken: string[]][] = [
  [
    "state",
    (name) =>
      checkField({ initial: "closed", states: [{ ...open, name }, closed], transitions: [{ ...close, from: [name] }] }),
    "states[0].name",
    inJavaScript,
  ],
  [
    "action",
    (action) => checkTransition({ action }),
    "transitions[0].action",
    [
      "create",
      "read",
      "update",
      "delete",
      "restore",
      "get",
      "each",
      "findOne",
      "sum",
      "history",
      "then",
      ...inJavaScript,
    ],
  ],
  [
    "event",
    (event) => checkTransition({ event }),
    "transitions[0].event",
    ["created", "updated", "deleted", "restored", ...inJavaScript],
  ],
];
for (const [what, checkName, place, taken] of names) {
  test(`S-020.4 which texts can be the name of ${what}`, async () => {
    for (const [values, expected] of [
      [["a", "aB1", long, "sys"], []],
      [["", "A", "a_b", "a.b", "1a", "é", `${long}n`, "a\n"], [[invalid, `fields[0].${place}`]]],
      [taken, [[reserved, `fields[0].${place}`]]],
    ] as const) {
      for (const value of values) {
        assert.deepEqual(await checkName(value), expected, JSON.stringify(value));
      }
    }
  });
}

const at = (code: string | undefined, ...places: string[]) => [code, ...places.map((place) => `fields[0]${place}`)];
const keys: Record<string, [problems: unknown[], check: () => Promise<unknown>]> = {
  "a field without its settings": [
    [at(missing, ""), at(missing, ""), at(missing, "")],
    () => check(file([{ id: "fld_cu_sta", name: "status", type: "state" }])),
  ],
  "keys of other types in a field": [
    [at(unknownKey, ".required"), at(unknownKey, ".default"), at(unknownKey, ".unique")],
    () => checkField({ required: true, default: "open", unique: true }),
  ],
  "wrong values in a field, and nothing about the states then": [
    [at(invalid, ".states"), at(invalid, ".transitions"), at(invalid, ".personal")],
    () => checkField({ initial: "gone", states: {}, transitions: "x", personal: "yes" }),
  ],
  "an empty list of states, so that no name is there": [
    [
      ...[at(unknownState, ".initial"), at(invalid, ".states")],
      ...[at(unknownState, ".transitions[0].from[0]"), at(unknownState, ".transitions[0].to")],
    ],
    () => checkField({ states: [] }),
  ],
  "an empty state and an empty transition": [
    [...["", "", ""].map(() => at(missing, ".states[2]")), ...["", "", ""].map(() => at(missing, ".transitions[0]"))],
    () => checkField({ states: [open, closed, {}], transitions: [{}] }),
  ],
  "no objects in the lists": [
    [at(invalid, ".states[2]"), at(invalid, ".states[3]"), at(invalid, ".transitions[0]")],
    () => checkField({ states: [open, closed, "open", []], transitions: [null] }),
  ],
  "wrong values in a state": [
    [at(invalid, ".states[0].id"), at(invalid, ".states[0].category"), at(invalid, ".states[0].effects")],
    () => checkState({ id: "fld_open", category: "old", effects: "live" }),
  ],
  "an unknown key and an unknown effect in a state": [
    [at(invalid, ".states[0].effects[1]"), at(unknownKey, '.states[0]["label"]')],
    () => checkState({ effects: ["live", "gone"], label: "Open" }),
  ],
  "wrong values in a transition": [
    [
      ...[at(invalid, ".transitions[0].from"), at(invalid, ".transitions[0].require[1]")],
      ...[at(invalid, ".transitions[0].event"), at(unknownKey, '.transitions[0]["guard"]')],
    ],
    () => checkTransition({ from: [], require: ["name", "a_b"], event: 5, guard: "x" }),
  ],
  "lists that are none in a transition": [
    [at(invalid, ".transitions[0].from"), at(invalid, ".transitions[0].require")],
    () => checkTransition({ from: "open", require: "name" }),
  ],
  "the first problem of a key only: it stands twice": [
    [at("schema.duplicate_key", ".states")],
    () => check(file([status]).replace('"transitions"', '"states":[],"transitions"')),
  ],
};
for (const [name, [problems, run]] of Object.entries(keys)) {
  test(`S-020.4 refuses ${name}`, async () => {
    assert.deepEqual(await run(), problems);
  });
}

test("S-020.4 initial, from and to name a state of their field, and each error names those there are", async () => {
  const wrong = {
    initial: "gone",
    transitions: [{ ...close, from: ["open", "lost"], to: 5 }],
  };
  assert.deepEqual(await checkField(wrong), [
    at(unknownState, ".initial"),
    at(unknownState, ".transitions[0].from[1]"),
    at(unknownState, ".transitions[0].to"),
  ]);
  const outcome = await readSchema(appWith({ "schema/a.json": file([{ ...status, ...wrong }]) }));
  assert.equal(outcome.ok ? 0 : outcome.problems.filter(({ message }) => /"open".*"closed"/.test(message)).length, 3);
  assert.match(onlyMessage(outcome) ?? "", /"gone".*"lost".*5/);
  // The state of another field is none of this one.
  const other = { ...phase, states: [{ ...open, name: "begun" }], initial: "open", transitions: [] };
  assert.deepEqual(await check(file([status, other])), [[unknownState, "fields[1].initial"]]);
  // An unknown name that stands twice in `from` is only unknown.
  assert.deepEqual(await checkTransition({ from: ["gone", "gone"] }), [
    at(unknownState, ".transitions[0].from[0]"),
    at(unknownState, ".transitions[0].from[1]"),
  ]);
});

test("RFC 13 rule 25: a state with a wrong name is there, and without states nothing is unknown", async () => {
  const states = [{ ...open, name: "Bad Name" }, closed];
  assert.deepEqual(await checkField({ initial: "Bad Name", states, transitions: [{ ...close, from: ["Bad Name"] }] }), [
    at(invalid, ".states[0].name"),
  ]);
  const { states: _, ...without } = status;
  assert.deepEqual(await check(file([without])), [at(missing, "")]);
});

test("S-020.4 two states with the same ID or name: one problem for all that are the same", async () => {
  const state = (id: string, name: string): Entry => ({ id: `st_${id}`, name, category: "new" });
  const last = state("open", "open");
  const cases: [states: Entry[], problems: unknown[]][] = [
    [[last, state("open", "b")], [at(sameState, ".states[0].id", ".states[1].id")]],
    [[last, state("b", "open")], [at(sameState, ".states[0].name", ".states[1].name")]],
    [[last, last], [at(sameState, ".states[0]", ".states[1]")]],
    [[last, last, last], [at(sameState, ".states[0]", ".states[1]", ".states[2]")]],
    [
      [last, state("open", "b"), state("c", "open")],
      [at(sameState, ".states[0].id", ".states[1].id"), at(sameState, ".states[0].name", ".states[2].name")],
    ],
    [
      [last, last, state("open", "b")],
      [
        at(sameState, ".states[0].id", ".states[1].id", ".states[2].id"),
        at(sameState, ".states[0].name", ".states[1].name"),
      ],
    ],
    // A reserved name is always reported as one, also in two states that are the same.
    [
      [last, state("a", "constructor"), state("a", "constructor")],
      [
        at(sameState, ".states[1].id", ".states[2].id"),
        at(reserved, ".states[1].name"),
        at(reserved, ".states[2].name"),
      ],
    ],
    // Another wrong name that stands twice is only reported as that.
    [[last, state("a", "B b"), state("b", "B b")], [at(sameState, ".states[1].name", ".states[2].name")]],
  ];
  for (const [states, problems] of cases) {
    assert.deepEqual(await checkField({ states, transitions: [] }), problems, JSON.stringify(states));
  }
  // States of two fields are compared when the files are merged.
  assert.deepEqual(await check(file([status, phase])), []);
});

test("S-020.4 two transitions with the same action, in one state field or in two", async () => {
  const action = (field: number, index: number) => `fields[${field}].transitions[${index}].action`;
  const twice = { ...status, transitions: [close, close] };
  assert.deepEqual(await check(file([twice])), [[sameAction, action(0, 0), action(0, 1)]]);
  assert.deepEqual(await check(file([status, { ...phase, transitions: [close] }])), [
    [sameAction, action(0, 0), action(1, 0)],
  ]);
  assert.deepEqual(await check(file([twice, { ...phase, transitions: [close] }])), [
    [sameAction, action(0, 0), action(0, 1), action(1, 0)],
  ]);
  const create = { ...close, action: "create" };
  assert.deepEqual(await checkField({ transitions: [create, create] }), [
    [reserved, action(0, 0)],
    [reserved, action(0, 1)],
  ]);
});

test("RFC 13 rule 24: an entry that stands twice in from, require or effects is one problem", async () => {
  assert.deepEqual(await checkTransition({ from: ["open", "closed", "open"], require: ["name", "name"] }), [
    at(invalid, ".transitions[0].from[0]", ".transitions[0].from[2]"),
    at(invalid, ".transitions[0].require[0]", ".transitions[0].require[1]"),
  ]);
  assert.deepEqual(await checkState({ effects: ["live", "live"] }), [
    at(invalid, ".states[0].effects[0]", ".states[0].effects[1]"),
  ]);
});

test("RFC 13 rule 15: what stands twice and is wrong is only reported as standing twice", async () => {
  assert.deepEqual(await checkTransition({ require: ["Name", "Name"] }), [
    at(invalid, ".transitions[0].require[0]", ".transitions[0].require[1]"),
  ]);
  assert.deepEqual(await checkState({ effects: ["gone", "gone"] }), [
    at(invalid, ".states[0].effects[0]", ".states[0].effects[1]"),
  ]);
  const old = { ...open, category: "old" };
  assert.deepEqual(await checkField({ states: [old, old, closed] }), [
    at(sameState, ".states[0]", ".states[1]"),
    at(invalid, ".states[0].category"),
    at(invalid, ".states[1].category"),
  ]);
  const wrong = { ...open, id: "ST", name: "B b" };
  assert.deepEqual(
    await checkField({ states: [closed, wrong, { ...wrong, category: "old" }], initial: "closed", transitions: [] }),
    [at(sameState, ".states[1]", ".states[2]"), at(invalid, ".states[2].category")],
  );
  // A key that stands twice in one object is compared with nothing else, and the name still counts as there.
  const twice = file([{ ...status, transitions: [close, { ...close, action: "other" }] }])
    .replace('"name":"open"', '"name":"closed","name":"open"')
    .replace('"action":"other"', '"action":"other","action":"close"');
  assert.deepEqual(await check(twice), [
    at("schema.duplicate_key", ".states[0].name"),
    at("schema.duplicate_key", ".transitions[1].action"),
  ]);
  const reservedKey = file([{ ...status, transitions: [close] }]).replace(
    '"action":"close"',
    '"action":"close","action":"create"',
  );
  assert.deepEqual(await check(reservedKey), [["schema.duplicate_key", "fields[0].transitions[0].action"]]);
});

test("RFC 13 rule 28: an append-only collection has no state field, and nothing in one is checked", async () => {
  const mode = { mode: "append-only" };
  assert.deepEqual(await check(file([status], mode)), [at(invalid, ".type")]);
  assert.deepEqual(await check(file([{ ...status, states: [], initial: "gone" }], mode)), [at(invalid, ".type")]);
});
