import assert from "node:assert/strict";
import { test } from "node:test";
import type { CatalogAction, CatalogField } from "@unpublished/contracts";
import type { Collection, Field } from "@unpublished/schema";
import { field, ofMessage, ofPlan, ofSurvey, ofTicket } from "../fixtures/helpdesk-catalog.ts";
import { app, collection, model, modelOf, ticket } from "../fixtures/helpdesk-model.ts";
import { goodCatalog } from "../support/good-catalog.ts";

const catalogOf = (collections: readonly Collection[]) => goodCatalog(modelOf([...collections]));

test("S-022.1 the catalog of a helpdesk, sorted by name, with the only one for a member", () => {
  const all = goodCatalog(model);
  const catalog = all.filter(({ owner }) => owner !== "core");
  const ofCore = all.slice(0, 6).map(({ name }) => name);
  assert.deepEqual(ofCore, [
    ...["core.member.update", "core.role.give", "core.role.take"],
    ...["create", "replace", "stop"].map((verb) => `core.token.${verb}`),
  ]);
  const isOfCustomer = ({ name }: CatalogAction) => name.startsWith("customer.");
  assert.deepEqual(
    catalog.filter((action) => !isOfCustomer(action)),
    [...ofSurvey, ofMessage, ...ofPlan, ...ofTicket],
  );
  assert.deepEqual(
    catalog.filter(isOfCustomer).map(({ name }) => name),
    ["customer.create", "customer.delete", "customer.restore", "customer.update"],
  );
});

test("S-022.3 the catalog is the same for every order of the collections, also as a text", () => {
  const expected = JSON.stringify(catalogOf(model.collections));
  for (let turn = 1; turn < model.collections.length; turn += 1) {
    const turned = [...model.collections.slice(turn), ...model.collections.slice(0, turn)];
    assert.equal(JSON.stringify(catalogOf(turned)), expected);
  }
  assert.equal(JSON.stringify(catalogOf(model.collections.toReversed())), expected);
});

const own = (name: string) => ({ owner: "app", id: `fld_${name}`, name });
const set = (required: boolean) => ({ required, unique: false });
const photo = { type: "file", kinds: ["jpg", "png"], maxSize: 5, sizes: [], public: true } as const;
const ofPhoto = { kinds: ["jpg", "png"], maxSize: 5 };
const money = { amount: "1.00", currency: "EUR" };
/** Each field, and what `create` and `update` hold for it. In `close`, which requires it, it is always the last one. */
const fields: [given: Field, create: CatalogField, update: CatalogField, close: CatalogField][] = [
  [
    { ...own("a"), type: "string", max: 512, ...set(false) },
    field("string", { max: 512 }, "nullable"),
    field("string", { max: 512 }, "nullable"),
    field("string", { max: 512 }, "notEmpty"),
  ],
  [
    { ...own("a"), type: "text", required: true, default: "Hello" },
    field("text", { default: "Hello" }, "notEmpty"),
    field("text", {}, "notEmpty"),
    field("text", {}, "notEmpty"),
  ],
  [
    { ...own("a"), type: "integer", ...set(true) },
    field("integer", {}, "required"),
    field("integer", {}),
    field("integer", {}),
  ],
  [
    { ...own("a"), type: "integer", min: 0, max: 0, default: 0, ...set(false) },
    field("integer", { min: 0, max: 0, default: 0 }, "nullable"),
    field("integer", { min: 0, max: 0 }, "nullable"),
    field("integer", { min: 0, max: 0 }),
  ],
  [
    { ...own("a"), type: "decimal", precision: 9, scale: 2, ...set(false) },
    field("decimal", { precision: 9, scale: 2 }, "nullable"),
    field("decimal", { precision: 9, scale: 2 }, "nullable"),
    field("decimal", { precision: 9, scale: 2 }),
  ],
  [
    { ...own("a"), type: "enum", options: ["x"], ...set(true) },
    field("enum", { options: ["x"] }, "required"),
    field("enum", { options: ["x"] }),
    field("enum", { options: ["x"] }),
  ],
  [
    { ...own("a"), type: "money", required: true, default: money },
    field("money", { default: money }),
    field("money", {}),
    field("money", {}),
  ],
  [
    { ...own("a"), type: "relation", target: app("col_plan"), global: true, ...set(false) },
    field("id", { collection: "plan" }, "nullable"),
    field("id", { collection: "plan" }, "nullable"),
    field("id", { collection: "plan" }),
  ],
  // `null` never passes for several, and in a transition they are not empty (rules 72 and 73).
  [
    { ...own("a"), type: "relation", target: app("col_plan"), global: true, many: true },
    field("id", { collection: "plan", many: true }),
    field("id", { collection: "plan", many: true }),
    field("id", { collection: "plan", many: true }, "notEmpty"),
  ],
  [
    { ...own("a"), ...photo, required: false, many: true },
    field("file", { ...ofPhoto, many: true }),
    field("file", { ...ofPhoto, many: true }),
    field("file", { ...ofPhoto, many: true }, "notEmpty"),
  ],
  [
    { ...own("a"), ...photo, required: false, many: false },
    field("file", { ...ofPhoto, many: false }, "nullable"),
    field("file", { ...ofPhoto, many: false }, "nullable"),
    field("file", { ...ofPhoto, many: false }),
  ],
  [
    { ...own("a"), ...photo, required: true, many: false },
    field("file", { ...ofPhoto, many: false }, "required"),
    field("file", { ...ofPhoto, many: false }),
    field("file", { ...ofPhoto, many: false }),
  ],
  ...(["bigint", "date", "time", "datetime"] as const).map((type): (typeof fields)[number] => [
    { ...own("a"), type, ...set(true) },
    field(type, {}, "required"),
    field(type, {}),
    field(type, {}),
  ]),
  ...(["float", "boolean", "zonedDatetime", "period"] as const).map((type): (typeof fields)[number] => [
    { ...own("a"), type, required: true } as Field,
    field(type, {}, "required"),
    field(type, {}),
    field(type, {}),
  ]),
];

test("RFC 14 rules 59 to 61: each type of field in create, update and a transition", () => {
  const status = ticket.fields.find((entry) => entry.type === "state");
  assert.ok(status?.type === "state");
  const [, close] = status.transitions;
  assert.ok(close);
  const state = { ...status, transitions: [{ ...close, require: [app("fld_a")] }] };
  for (const [given, ...expected] of fields) {
    const catalog = catalogOf([collection("ticket", [given, state]), ...model.collections.slice(0, 4)]);
    const found = ["create", "update", "close"].map(
      (verb) => catalog.find(({ name }) => name === `ticket.${verb}`)?.input.a,
    );
    assert.deepEqual(found, expected, given.type);
  }
});

test("S-022.1 a transition takes each field that it requires, and each state field has its transitions", () => {
  const status = ticket.fields.find((entry) => entry.type === "state");
  assert.ok(status?.type === "state");
  const step = { from: [app("st_open")], to: app("st_done") };
  const catalog = goodCatalog(
    modelOf([
      collection("ticket", [
        { ...own("reason"), type: "string", max: 9, default: "none", ...set(true) },
        { ...own("due"), type: "date", ...set(false) },
        { ...status, transitions: [{ action: "close", ...step, require: [app("fld_due"), app("fld_reason")] }] },
        { ...status, ...own("phase"), transitions: [{ action: "ship", ...step, require: [] }] },
      ]),
    ]),
  );
  const transitions = catalog.filter(({ source }) => source === "transition");
  assert.deepEqual(
    transitions.map(({ name, input, output, writes }) => [name, input, Object.keys(output), writes]),
    [
      [
        "ticket.close",
        {
          id: field("id", { collection: "ticket", target: true }, "required"),
          reason: field("string", { max: 9 }, "notEmpty"),
          due: field("date", {}),
        },
        ["id", "version", "status"],
        ["ticket.due", "ticket.reason", "ticket.status"],
      ],
      [
        "ticket.ship",
        { id: field("id", { collection: "ticket", target: true }, "required") },
        ["id", "version", "phase"],
        ["ticket.phase"],
      ],
    ],
  );
});

test("RFC 14 rule 69: links and files are written like any field, and a transition has only those that it requires", () => {
  const step = { from: [app("st_open")], to: app("st_done") };
  const status = ticket.fields.find((entry) => entry.type === "state");
  assert.ok(status?.type === "state");
  const catalog = catalogOf([
    collection("plan", []),
    collection("ticket", [
      { ...own("plans"), type: "relation", target: app("col_plan"), global: true, many: true },
      { ...own("photos"), ...photo, required: false, many: true },
      { ...own("scan"), ...photo, required: false, many: false },
      { ...status, transitions: [{ action: "close", ...step, require: [app("fld_photos")] }] },
    ]),
  ]);
  const found = catalog.filter(({ name }) => ["ticket.close", "ticket.update"].includes(name));
  assert.deepEqual(
    found.map(({ name, input, writes }) => [name, Object.keys(input), writes]),
    [
      ["ticket.close", ["id", "photos"], ["ticket.photos", "ticket.status"]],
      ["ticket.update", ["id", "plans", "photos", "scan"], ["ticket.photos", "ticket.plans", "ticket.scan"]],
    ],
  );
});

test("S-022.1 a new optional field is in create and update", () => {
  const due: Field = { ...own("due"), type: "date", ...set(false) };
  const catalog = catalogOf([...model.collections.slice(0, 4), { ...ticket, fields: [...ticket.fields, due] }]);
  for (const [verb, last] of [
    ["create", "resolution"],
    ["update", "resolution"],
  ] as const) {
    const names = Object.keys(catalog.find(({ name }) => name === `ticket.${verb}`)?.input ?? {});
    assert.deepEqual(names.slice(-2), [last, "due"]);
  }
});

test("the ID of a collection counts together with its owner", () => {
  const link = { ...own("a"), type: "relation", global: false, onDelete: "restrict", ...set(false) } as const;
  const catalog = catalogOf([
    collection("ticket", [{ ...link, target: { owner: "csat", id: "col_ticket" } }]),
    collection("csat.survey", [{ ...link, target: app("col_ticket") }], { owner: "csat", id: "col_ticket" }),
  ]);
  assert.deepEqual(
    catalog
      .filter(({ source, name }) => source === "collection" && name.endsWith(".create"))
      .map(({ input }) => input.a?.settings.collection),
    ["ticket", "csat.survey"],
  );
});

test("RFC 14 rule 12: the catalog is a copy that nobody can change, at every depth", () => {
  const given = { ...money };
  const options = ["x"];
  const kinds = ["pdf"] as const;
  const catalog = goodCatalog(
    modelOf([
      collection("a", [
        { ...own("b"), type: "money", required: false, default: given },
        { ...own("c"), type: "enum", options, ...set(false) },
        { ...own("d"), ...photo, kinds, required: false, many: true },
      ]),
    ]),
  );
  const parts: unknown[] = [catalog];
  for (const part of parts) {
    assert.ok(Object.isFrozen(part), JSON.stringify(part));
    parts.push(...Object.values(part as object).filter((inner) => typeof inner === "object"));
  }
  assert.ok(parts.length > 20);
  // The model stays as it was.
  assert.ok(!Object.isFrozen(given) && !Object.isFrozen(options) && !Object.isFrozen(kinds));
});
