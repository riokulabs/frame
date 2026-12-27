import assert from "node:assert/strict";
import { test } from "node:test";
import { modelOf } from "../merge/support/merge-files.ts";
import { access, app, faultsOf, files, filter, model, read, reread, stored, survey } from "./support/desk.ts";

const everything = {
  and: [
    { not: { field: "status", op: "eq", value: "open" } },
    { field: "createdAt", op: "lt", value: "2026-12-23T10:00:00Z" },
    { field: "assignee", op: "eq", value: { param: "me" } },
    { field: "version", op: "isEmpty" },
    { field: "customer", op: "isEmpty" },
    { relation: "customer", some: { field: "stage", op: "in", value: ["lead"] } },
    { relation: "tasks", none: { field: "done", op: "eq", value: true } },
  ],
};
/** The files with other names in place of these. IDs stay. */
const renamed = (names: Record<string, string>) =>
  modelOf(
    JSON.parse(JSON.stringify(files), (key, value) =>
      ["name", "target", "initial", "to"].includes(key)
        ? (names[value] ?? value)
        : key === "from"
          ? value.map((one: string) => names[one] ?? one)
          : value,
    ),
  );

const elsewhere =
  "One that leads here from another collection has the plural of that collection as its name, or the one that the relation gives it.";

test("RFC 21 rule 9: what is stored is read again as the same, also from JSON", () => {
  const first = read(everything, access);
  assert.ok(first.ok);
  const before = JSON.stringify(everything);
  const again = reread(JSON.parse(JSON.stringify(first.condition)), access);
  assert.deepEqual(again, first);
  assert.equal(JSON.stringify(everything), before);
});

test("RFC 21 rule 9: a new name for a state, a field and a collection changes nothing", () => {
  const first = read(everything, access);
  assert.ok(first.ok);
  const other = renamed({ open: "fresh", status: "phase", stage: "step", task: "job", ticket: "case", done: "ready" });
  assert.deepEqual(reread(first.condition, access, other), first);
  // The old names are gone, and the new ones lead to the same.
  assert.equal(read(everything, access, other).ok, false);
  const phase = read({ field: "phase", op: "eq", value: "fresh" }, access, other);
  assert.deepEqual(stored(phase), { field: app("fld_status"), op: "eq", value: "st_open" });
});

test("RFC 21 rules 9 and 36: an amount and its currency are stored by the ID of the field, also after a new name", () => {
  const cost = {
    and: [
      { field: "cost", op: "lte", value: { amount: "100.00", currency: "EUR" } },
      { field: "cost.currency", op: "in", value: ["EUR", "KWD"] },
    ],
  };
  const first = read(cost);
  assert.deepEqual(stored(first), {
    and: [
      { field: app("fld_cost"), op: "lte", value: { amount: "100.00", currency: "EUR" } },
      { field: { currencyOf: app("fld_cost") }, op: "in", value: ["EUR", "KWD"] },
    ],
  });
  assert.deepEqual(reread(JSON.parse(JSON.stringify(stored(first))), filter, renamed({ cost: "fee" })), first);
  const [wrong, other] = [{ currencyOf: app("fld_size") }, { currencyOf: { ...app("fld_cost"), secret: 1 } }];
  for (const field of [wrong, other]) {
    assert.deepEqual(
      faultsOf(reread({ field, op: "eq", value: "EUR" })).map(([at]) => at),
      ["field"],
    );
  }
});

test("RFC 21 rule 9: one that names something that was removed is refused", () => {
  const first = read({
    and: [
      { field: "body", op: "contains", value: "a" },
      { relation: "tasks", some: { and: [] } },
    ],
  });
  assert.ok(first.ok);
  const { "schema/task.json": _, ...others } = files;
  const ticket = files["schema/ticket.json"] as unknown as { fields: { name: string }[] };
  const fields = ticket.fields.filter(({ name }) => ["size", "customer"].includes(name));
  const less = modelOf({ ...others, "schema/ticket.json": { ...ticket, fields } }, [survey]);
  const system = '"id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy"';
  assert.deepEqual(faultsOf(reread(first.condition, filter, less)), [
    ["and[0].field", `Expected: one of these: "size", "customer", ${system}.`],
    ["and[1].relation", `Expected: one of these: "customer". ${elsewhere}`],
  ]);
});

test("RFC 21 rules 8 and 9: one that was stored for `filter` has to keep the limits of `access`", () => {
  const first = read({ field: "size", op: "in", value: Array.from({ length: 501 }, () => 1) });
  assert.ok(first.ok);
  assert.deepEqual(faultsOf(reread(first.condition, access)), [["value", "Expected: at most 500 values in a list."]]);
});

test("RFC 21 rule 9: one with a state or an option that was removed is refused", () => {
  const less = structuredClone(model) as unknown as {
    collections: { fields: { states?: object[]; options?: string[] }[] }[];
  };
  for (const { states, options } of less.collections.flatMap(({ fields }) => fields)) {
    states?.pop();
    options?.pop();
  }
  const first = read({
    or: [
      { field: "status", op: "eq", value: "closed" },
      { field: "priority", op: "in", value: ["low", "high"] },
    ],
  });
  assert.ok(first.ok);
  assert.deepEqual(faultsOf(reread(first.condition, filter, less as unknown as typeof model)), [
    ["or[0].value", 'Expected: one of these: "open".'],
    ["or[1].value[1]", 'Expected: one of these: "low".'],
  ]);
});

test("RFC 21 rule 9: a stored one is checked in the same way, and names are no IDs", () => {
  const status = app("fld_status");
  const bad: [unknown, string][] = [
    [{ field: "status", op: "isEmpty" }, "field"],
    [{ field: { ...status, secret: 1 }, op: "isEmpty" }, "field"],
    [{ field: { owner: "csat", id: "fld_status" }, op: "isEmpty" }, "field"],
    [{ field: { system: "workspace_id" }, op: "isEmpty" }, "field"],
    [{ field: { system: "id", id: "fld_status" }, op: "isEmpty" }, "field"],
    [{ field: status, op: "eq", value: "open" }, "value"],
    [{ field: status, op: "lt", value: "st_open" }, "op"],
    [{ field: status, op: "isEmpty", secret: 1 }, ""],
    [{ field: app("fld_size"), op: "in", value: Array.from({ length: 1001 }, () => 1) }, "value"],
    [{ relation: "customer", some: { and: [] } }, "relation"],
    [{ relation: { to: status }, some: { and: [] } }, "relation"],
    [{ relation: { to: app("fld_devices") }, some: { and: [] } }, "relation"],
    [
      { relation: { from: { collection: app("col_ticket"), field: app("fld_customer") } }, some: { and: [] } },
      "relation",
    ],
    [{ relation: { to: app("fld_customer") }, every: { and: [] } }, "every"],
  ];
  for (const [input, place] of bad) {
    assert.deepEqual(
      faultsOf(reread(input)).map(([at]) => at),
      [place],
      JSON.stringify(input),
    );
  }
  assert.equal(read({ field: status, op: "isEmpty" }).ok, false);
});

test("RFC 21: what is checked has the kind, and the form and collection of each part", () => {
  const outcome = read(everything, access, model);
  assert.ok(outcome.ok);
  assert.deepEqual(JSON.parse(JSON.stringify(outcome.checked)), {
    kind: "access",
    condition: {
      and: [
        { not: { field: app("fld_status"), op: "eq", value: "st_open", form: "text" } },
        { field: { system: "createdAt" }, op: "lt", value: "2026-12-23T10:00:00Z", form: "datetime" },
        {
          ...{ field: app("fld_assignee"), op: "eq", value: { param: "me" }, form: "id" },
          collection: { owner: "core", id: "col_member" },
        },
        { field: { system: "version" }, op: "isEmpty", form: "integer" },
        { field: app("fld_customer"), op: "isEmpty", form: "id", collection: app("col_customer") },
        {
          relation: { to: app("fld_customer") },
          collection: app("col_customer"),
          some: { field: app("fld_stage"), op: "in", value: ["st_lead"], form: "text" },
        },
        {
          relation: { from: { collection: app("col_task"), field: app("fld_ticket") } },
          collection: app("col_task"),
          none: { field: app("fld_done"), op: "eq", value: true, form: "boolean" },
        },
      ],
    },
  });
});
