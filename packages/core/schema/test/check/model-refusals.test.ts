// What is refused in a schema file or while merging is refused in a model too (RFC 13 rule 75).
import assert from "node:assert/strict";
import { test } from "node:test";
import { csat, type Loose, note, plan, refusalsOf, task } from "./support/small-model.ts";

const invalid = "schema.invalid_value";
const fields = `${note}.fields`;
const cases: [what: string, change: (note: Loose, all: Loose[]) => void, ...expected: string[]][] = [
  ["an unknown key", (n) => (n.fields[1].requird = true), "schema.unknown_key", `${fields}[1]["requird"]`],
  ["an unknown key of a collection", (n) => (n.format = 1), "schema.unknown_key", `${note}.format`],
  ["a missing key", (n) => delete n.plural, "schema.missing_key", note],
  ["a default that is absent", (n) => delete n.fields[1].required, "schema.missing_key", `${fields}[1]`],
  ["no owner", (n) => delete n.fields[1].owner, "schema.missing_key", `${fields}[1]`],
  ["a wrong value", (n) => (n.fields[2].max = "5"), invalid, `${fields}[2].max`],
  ["settings that do not fit", (n) => (n.fields[2].max = 0), invalid, `${fields}[2].max`],
  ["a number that is too large", (n) => (n.fields[2].max = Number.POSITIVE_INFINITY), invalid, `${fields}[2].max`],
  ["a wrong default", (n) => (n.fields[2].default = 9), invalid, `${fields}[2].default`],
  ["an unknown type", (n) => (n.fields[1].type = "blob"), invalid, `${fields}[1].type`],
  ["a wrong ID", (_, [, , , t]) => (t.fields[0].id = "note"), invalid, `${task}.fields[0].id`],
  ["a reserved name", (n) => (n.fields[2].name = "version"), "schema.reserved_name", `${fields}[2].name`],
  ["a wrong name, once, although others point to it", (n) => (n.fields[1].name = "Body"), invalid, `${fields}[1].name`],
  ["a name of the framework", (_, [, , , t]) => (t.name = "core.role"), "schema.reserved_name", `${task}.name`],
  ["an unknown state", (n) => (n.fields[3].initial.id = "st_x"), "schema.unknown_state", `${fields}[3].initial`],
  [
    "a state that stands twice",
    (n) => (n.fields[3].states[1].name = "open"),
    ...["schema.duplicate_state", `${fields}[3].states[0].name`, `${fields}[3].states[1].name`],
  ],
  [
    "a transition that stands twice",
    (n) => n.fields[3].transitions.push(n.fields[3].transitions[0]),
    ...["schema.duplicate_transition", `${fields}[3].transitions[0].action`, `${fields}[3].transitions[1].action`],
  ],
  ["a wrong owner", (_, [, , , t]) => (t.owner = "csat"), "schema.wrong_owner", `${task}.name`],
  ["a name with a dot in the app", (n) => (n.name = "crm.note"), "schema.wrong_owner", `${note}.name`],
  [
    "an ID that stands twice",
    (_, [, , , t]) => (t.fields[0].id = "fld_plan"),
    ...["schema.duplicate_id", `${fields}[0].id`, `${task}.fields[0].id`],
  ],
  [
    "a name that stands twice",
    (_, [, , , t]) => (t.name = "note"),
    ...["schema.duplicate_name", `${note}.name`, `${task}.name`],
  ],
  ["the key of a plugin as a name", (_, [, , , t]) => (t.plural = "csat"), "schema.duplicate_name", `${task}.plural`],
  [
    "an unknown collection",
    (n) => (n.fields[0].target.id = "col_x"),
    "schema.unknown_collection",
    `${fields}[0].target`,
  ],
  ["an unknown field", (n) => (n.title.id = "fld_x"), "schema.unknown_field", `${note}.title`],
  [
    "an unknown field in an index",
    (n) => (n.indexes[0][0].field.id = "fld_x"),
    "schema.unknown_field",
    `${note}.indexes[0][0]`,
  ],
  [
    "an unknown field in a transition",
    (n) => (n.fields[3].transitions[0].require[0].id = "fld_x"),
    ...["schema.unknown_field", `${fields}[3].transitions[0].require[0]`],
  ],
  ["no reference", (n) => (n.title = "body"), invalid, `${note}.title`],
  ["no part of an index", (n) => (n.indexes[0][1] = { system: "owner" }), invalid, `${note}.indexes[0][1]`],
  ["a text in an index", (n) => (n.indexes[0][1] = { field: n.title }), invalid, `${note}.indexes[0][1]`],
  [
    "a global collection that points into a workspace",
    (_, [, n, p]) => p.fields.push({ ...n.fields[0], id: "fld_task", target: { owner: "app", id: "col_task" } }),
    ...["schema.invalid_target", `${plan}.fields[0].target`],
  ],
  [
    "too many fields",
    (n) => {
      for (let at = 0; at < 250; at++) {
        n.fields.push({ ...n.fields[1], id: `fld_n${at}`, name: `n${at}` });
      }
    },
    ...["schema.collection_too_large", note],
  ],
  [
    "an index that is too large",
    (n) => {
      for (const at of [0, 1]) {
        n.fields.push({
          owner: "app",
          id: `fld_s${at}`,
          name: `s${at}`,
          type: "string",
          max: 5,
          required: false,
          unique: false,
        });
      }
      n.indexes.push([{ field: { owner: "app", id: "fld_s0" } }, { field: { owner: "app", id: "fld_s1" } }]);
    },
    ...["schema.index_too_large", `${note}.indexes[1]`],
  ],
  [
    "a stored name that is too long",
    (n) => (n.fields[1].name = "aBCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMN"),
    ...["schema.name_too_long", `${fields}[1].name`],
  ],
  ["`many: false` on a relation", (n) => (n.fields[0].many = false), "schema.unknown_key", `${fields}[0].many`],
  [
    "several records",
    (_, [, , , t]) => {
      const { required: _r, unique: _u, ...rest } = t.fields[0];
      t.fields[0] = { ...rest, many: true, onDelete: "restrict" };
    },
    invalid,
    `${task}.fields[0].many`,
  ],
  ["a wrong `global`", (n) => (n.fields[0].global = false), invalid, `${fields}[0].global`],
  ["another owner of a field", (n) => (n.fields[1].owner = "csat"), invalid, `${fields}[1].owner`],
  ["another owner in a reference", (n) => (n.title.owner = "csat"), invalid, `${note}.title.owner`],
  ["a relation that nobody has", (n) => n.pointedAtBy.pop(), invalid, `${note}.pointedAtBy`],
  ["relations in another order", (n) => n.pointedAtBy.reverse(), invalid, `${note}.pointedAtBy`],
  ["collections in another order", (_, all) => all.reverse(), invalid, `${csat}`],
];
for (const [what, change, ...expected] of cases) {
  test(`RFC 13 rule 75: a model is refused for ${what}`, () => {
    assert.deepEqual(
      refusalsOf((m) => change(m.collections[1], m.collections)),
      [expected],
    );
  });
}
