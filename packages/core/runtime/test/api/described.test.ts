// What an edge hears about an app (RFC 37 rule 27): the example app with a plugin, written out.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readQuestion } from "@unpublished/data";
import { prepareApp } from "@unpublished/runtime";
import type { Field, Model } from "@unpublished/schema";
import { describedOf } from "../../src/api/api.ts";
import { appWith, example } from "../support/example-app.ts";

const marks = {
  ...{ role: "s3cretrole", setting: "s3cretsetting", condition: "s3cretcondition" },
  ...{ message: "s3cretmessage", must: "s3cretmust" },
};
/** One field of each type that a file can have. */
const kinds = {
  ...{ format: 1, id: "col_kind", name: "kind", plural: "kinds", scope: "workspace" },
  fields: [
    ...["string", "text", "integer", "number", "bigint", "float", "boolean", "date", "time", "datetime"],
    ...["decimal", "enum", "money", "zonedDatetime", "period"],
  ].map((type) => ({
    ...{ id: `fld_a${type.toLowerCase()}`, name: `a${type}`, type, personal: false },
    ...(type === "decimal" ? { precision: 6, scale: 2 } : {}),
    ...(type === "enum" ? { options: ["low"] } : {}),
  })),
};
const contracts = join(import.meta.dirname, "../../../contracts");

/** With an action that runs as a role, an access rule with a condition, and a plugin with a setting and a collection. */
async function prepared() {
  const folder = await appWith({
    ...{ ...example, "package.json": { type: "module" } },
    "app.config.json": { app: "helpdesk", plugins: ["csat"], settings: { csat: { sender: marks.setting } } },
    "access/rules.js":
      'import { allow, defineRestriction, defineRole } from "@unpublished/contracts";\n' +
      `export const closed = defineRestriction("ticket.read", { message: "${marks.message}", ` +
      `must: ({ record }) => record.name.eq("${marks.must}") });\n` +
      `export default defineRole("${marks.role}", { grants: [allow("ticket.read", ` +
      `{ where: ({ record }) => record.name.eq("${marks.condition}") })] });`,
    "schema/kind.json": kinds,
    "actions/escalate.js":
      'export default { name: "ticket.escalate", summary: "Hands it to somebody else", input: {}, output: {}, ' +
      `risk: "low", runsAs: "${marks.role}", run() {} };`,
    "node_modules/csat/package.json": { type: "module" },
    "node_modules/csat/plugin.manifest.json": {
      ...{ format: 1, key: "csat", module: "./index.js", schema: ["csat.survey"] },
      settings: { type: "object", properties: { sender: { type: "string" } } },
    },
    "node_modules/csat/index.js": 'export default { key: "csat" };',
    "node_modules/csat/schema/survey.json": {
      ...{ format: 1, id: "col_survey", name: "csat.survey", plural: "surveys", scope: "workspace" },
      fields: [
        { id: "fld_about", name: "about", type: "relation", target: "ticket", onDelete: "cascade", personal: false },
        { id: "fld_fee", name: "fee", type: "money", personal: false },
      ],
    },
  });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(contracts, join(folder, "node_modules/@unpublished/contracts"));
  const outcome = await prepareApp(folder, {}, { outside: false });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.value;
}
const { model: written, actions: made } = await prepared();
/** With `kind` for all workspaces. No app with such a collection can be prepared yet, because it gets no table. */
const actions = {
  catalog: made.catalog.map((one) => (one.name.startsWith("kind.") ? { ...one, systemWorkspaceOnly: true } : one)),
};
const score: Field = {
  owner: "csat",
  id: "fld_score",
  name: "csat_score",
  type: "integer",
  required: false,
  unique: false,
};
const counter: Field = { owner: "app", id: "fld_counter", name: "counter", type: "number", unique: true };
const priority: Field = {
  ...{ owner: "app", id: "fld_priority", name: "priority", type: "enum", options: ["low", "high"] },
  ...{ required: true, unique: false, personal: false },
};
const watchers: Field = {
  ...{ owner: "app", id: "fld_watchers", name: "watchers", type: "relation", many: true, personal: false },
  ...{ target: { owner: "core", id: "col_member" }, global: true },
};
/** A state where nobody said whether it is personal. */
const withoutMark = (field: Field): Field => {
  const { personal: _, ...rest } = field;
  return field.type === "state" ? (rest as Field) : field;
};
/** With fields that no schema file of the example has: one of a plugin, and of the types that are described otherwise. */
const model: Model = {
  ...written,
  collections: written.collections.map((one) =>
    one.name === "ticket"
      ? { ...one, fields: [...one.fields.map(withoutMark), score, counter, priority, watchers] }
      : one.name === "kind"
        ? { ...one, scope: "global" }
        : one,
  ),
};
const described = describedOf(model, actions);
const collectionNamed = (name: string) => described.collections.find((one) => one.name === name);

const equal = ["isEmpty", "eq", "in"];
const ordered = [...equal, "lt", "lte", "gt", "gte"];
const always = { required: true, nullable: false, notEmpty: false };
const perhaps = { required: false, nullable: true, notEmpty: false };
const plain = { personal: false, sorts: true };
const member = {
  ...{ type: "id", settings: { collection: "core.member" }, ...perhaps },
  ...{ personal: false, compares: equal, sorts: false },
};
const system = (collection: string) => ({
  id: { type: "id", settings: { collection }, ...always, ...plain, compares: equal },
  version: { type: "integer", settings: {}, ...always, ...plain, compares: ordered },
  createdAt: { type: "datetime", settings: {}, ...always, ...plain, compares: ordered },
  createdBy: member,
  updatedAt: { type: "datetime", settings: {}, ...always, ...plain, compares: ordered },
  updatedBy: member,
});
const link = (collection: string, rest: object = {}) => ({
  ...{ type: "id", settings: { collection }, ...perhaps, personal: false, compares: equal, sorts: false },
  ...rest,
});
const name = {
  ...{ type: "string", settings: { max: 512 }, ...always, ...plain },
  // Not until its form without capitals is there (RFC 27 rule 17).
  sorts: false,
  compares: [...ordered, "contains", "startsWith", "ieq", "icontains", "istartsWith"],
};

test("RFC 37 rules 21 and 27, RFC 13 rule 65: a collection with each field, and what a question can do with it", () => {
  assert.deepEqual(
    described.collections.map((one) => one.name),
    ["core.member", "csat.survey", "customer", "kind", "message", "team", "ticket"],
  );
  assert.deepEqual(collectionNamed("ticket"), {
    ...{ name: "ticket", owner: "app", plural: "tickets" },
    fields: {
      ...{ ...system("ticket"), name, customer: link("customer"), team: link("team") },
      status: {
        type: "state",
        settings: { field: "ticket.status", states: ["open", "waiting", "closed"] },
        ...always,
        ...plain,
        compares: equal,
      },
      // Nobody said whether these two are personal.
      csat_score: { type: "integer", settings: {}, ...perhaps, personal: true, compares: ordered, sorts: true },
      counter: { type: "number", settings: {}, ...always, personal: true, compares: ordered, sorts: true },
      priority: { type: "enum", settings: { options: ["low", "high"] }, ...always, ...plain, compares: equal },
      watchers: link("core.member", {
        settings: { collection: "core.member", many: true },
        nullable: false,
        compares: [],
      }),
    },
    relations: {
      customer: { collection: "customer", single: true },
      team: { collection: "team", single: true },
      "message.ticket": { collection: "message", single: false },
      "csat.survey.about": { collection: "csat.survey", single: false },
    },
  });
  assert.deepEqual(collectionNamed("csat.survey"), {
    ...{ name: "csat.survey", owner: "csat", plural: "surveys" },
    fields: {
      ...{ ...system("csat.survey"), about: link("ticket") },
      fee: {
        ...{ type: "money", settings: {}, ...perhaps, personal: false, sorts: false },
        compares: ["isEmpty", "lt", "lte", "gt", "gte"],
      },
    },
    relations: { about: { collection: "ticket", single: true } },
  });
  assert.equal(collectionNamed("message")?.fields["ticket"]?.personal, true);
});

test("RFC 50 rules 14 to 17: of the core, only the members are described, and their name is personal", () => {
  assert.deepEqual(collectionNamed("core.member"), {
    ...{ name: "core.member", owner: "core", plural: "members" },
    fields: { ...system("core.member"), name: { ...name, ...perhaps, personal: true } },
    relations: {},
  });
  const more = { ...model, core: [...model.core, { ...model.core[0], id: "col_other", name: "core.other" }] } as Model;
  assert.deepEqual(describedOf(more, actions).collections, described.collections);
});

test("RFC 21 rule 4, RFC 27 rule 8: a question takes just the comparisons and the orders that are described", () => {
  const fields = ["ticket", "kind", "core.member"].flatMap((from) =>
    Object.entries(collectionNamed(from)?.fields ?? {}).map(([field, about]) => ({ from, field, ...about })),
  );
  for (const { from, field, compares, sorts } of fields) {
    assert.equal(readQuestion(model, { from, sort: [field] }).ok, sorts, field);
    for (const op of [...name.compares, "ne"]) {
      const outcome = readQuestion(model, { from, where: { field, op, ...(op === "isEmpty" ? {} : { value: {} }) } });
      const isRefused =
        !outcome.ok && outcome.faults.some(({ field: at }) => at === "where.op" || at === "where.field");
      assert.equal(!isRefused, compares.includes(op), `${field} ${op}`);
    }
  }
});

test("RFC 37 rule 27: each action as the catalog has it, but without the role that it runs as", () => {
  const { catalog } = actions;
  assert.equal(catalog.find((one) => one.name === "ticket.escalate")?.runsAs, marks.role);
  assert.deepEqual(
    described.actions,
    catalog.map((action) => Object.fromEntries(Object.entries(action).filter(([key]) => key !== "runsAs"))),
  );
  // Whoever writes the documents leaves these out (rule 31).
  assert.equal(described.actions.find((one) => one.name === "kind.create")?.systemWorkspaceOnly, true);
});

test("RFC 37 rule 27: it is the same in whatever order the files were read", () => {
  const turned: Model = {
    ...model,
    collections: model.collections.map((one) => ({ ...one, pointedAtBy: one.pointedAtBy.toReversed() })).toReversed(),
  };
  const again = describedOf(turned, { catalog: actions.catalog.toReversed() });
  assert.equal(JSON.stringify(again), JSON.stringify(described));
});

test("RFC 37 rule 27: nothing of a role, a restriction or a setting stands in it, and nobody can change it", () => {
  const text = JSON.stringify(described);
  for (const mark of Object.values(marks)) {
    assert.ok(!text.includes(mark), mark);
  }
  const [action] = described.actions;
  const ticket = collectionNamed("ticket");
  for (const part of [described.actions, action, action?.input, ticket?.fields["name"]?.compares, ticket?.relations]) {
    assert.ok(Object.isFrozen(part));
  }
});
