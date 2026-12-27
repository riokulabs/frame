import assert from "node:assert/strict";
import { test } from "node:test";
import { type Field, mergeSchema, readSchema, typesOf } from "@unpublished/schema";
import { model } from "./fixtures/helpdesk-model.ts";
import { appWith } from "./support/schema-folders.ts";

const collection = (name: string, fields: object[], more: object = {}) =>
  JSON.stringify({ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace", fields, ...more });
const field = (name: string, type: string, more: object = {}) => ({ id: `fld_${name}`, name, type, ...more });

/** What no file can describe yet, but the model can. */
const further: readonly Field[] = [
  {
    ...{ owner: "app", id: "fld_related", name: "related", type: "relation", many: true },
    ...{ target: { owner: "app", id: "col_ticket" }, global: false, onDelete: "unlink" },
  },
  {
    ...{ owner: "app", id: "fld_photo", name: "photo", type: "file", kinds: ["png"], many: false, maxSize: 1 },
    ...{ sizes: [], public: false, required: false },
  },
];

async function textOf(files: Record<string, string>, more: readonly Field[] = []) {
  const read = await readSchema(appWith(files));
  assert.ok(read.ok, JSON.stringify(read));
  const merged = mergeSchema(read.version, []);
  assert.ok(merged.ok, JSON.stringify(merged));
  const collections = merged.model.collections.map((one) =>
    one.name === "ticket" ? { ...one, fields: [...one.fields, ...more] } : one,
  );
  return typesOf({ ...merged.model, collections });
}
const namesIn = (text: string) => [...text.matchAll(/^ {4}"([^"]+)": /gm)].map(([, name]) => name);

const everyField = [
  field("subject", "string", { max: 100, required: true }),
  field("body", "text"),
  field("count", "integer", { required: true, default: 1 }),
  field("price", "decimal", { precision: 10, scale: 2, required: true }),
  field("bytes", "bigint"),
  field("weight", "float"),
  field("urgent", "boolean", { default: false }),
  field("kind", "enum", { options: ["bug", "question"], required: true }),
  field("day", "date"),
  field("hour", "time"),
  field("due", "datetime"),
  field("meeting", "zonedDatetime"),
  field("stay", "period"),
  field("cost", "money"),
  field("parent", "relation", { target: "ticket", inverse: "children" }),
  field("owner", "relation", { target: "core.member", required: true }),
  field("serial", "number"),
  field("status", "state", {
    initial: "open",
    states: [
      { id: "st_open", name: "open", category: "active" },
      { id: "st_done", name: "done", category: "done" },
    ],
    transitions: [{ action: "close", from: ["open"], to: "done" }],
  }),
];

test("RFC 46 rules 6, 7 and 15 to 21: the text of an app with every type of field", async () => {
  const files = {
    "schema/ticket.json": collection("ticket", everyField),
    "schema/entry.json": collection("entry", [field("amount", "integer")], { mode: "append-only" }),
  };
  const text = `// Written from the schema files. Do not edit it: the next start writes it again.
import type { Decimal, Kinds, Money, Unavailable } from "@unpublished/sdk";
declare module "@unpublished/sdk" {
  interface Registry {
    "core.member": {
      record: {
        readonly "id": Kinds["id"];
        readonly "version": Kinds["integer"];
        readonly "createdAt": Kinds["datetime"];
        readonly "createdBy": Kinds["id"] | null;
        readonly "updatedAt": Kinds["datetime"];
        readonly "updatedBy": Kinds["id"] | null;
        readonly "name": Kinds["string"] | null;
      };
      create: never;
      update: never;
      numbers: never;
      links: {
        readonly "ticket.owner": readonly ["ticket"];
      };
    };
    "entry": {
      record: {
        readonly "id": Kinds["id"];
        readonly "version": Kinds["integer"];
        readonly "createdAt": Kinds["datetime"];
        readonly "createdBy": Kinds["id"] | null;
        readonly "updatedAt": Kinds["datetime"];
        readonly "updatedBy": Kinds["id"] | null;
        readonly "amount": Kinds["integer"] | null;
      };
      create: {
        "amount"?: Kinds["integer"] | null;
      };
      update: never;
      numbers: never;
      links: {
      };
    };
    "ticket": {
      record: {
        readonly "id": Kinds["id"];
        readonly "version": Kinds["integer"];
        readonly "createdAt": Kinds["datetime"];
        readonly "createdBy": Kinds["id"] | null;
        readonly "updatedAt": Kinds["datetime"];
        readonly "updatedBy": Kinds["id"] | null;
        readonly "subject": Kinds["string"];
        readonly "body": Kinds["text"] | null;
        readonly "count": Kinds["integer"];
        readonly "price": Kinds["decimal"];
        readonly "bytes": Kinds["bigint"] | null;
        readonly "weight": Kinds["float"] | null;
        readonly "urgent": Kinds["boolean"] | null;
        readonly "kind": "bug" | "question";
        readonly "day": Kinds["date"] | null;
        readonly "hour": Kinds["time"] | null;
        readonly "due": Kinds["datetime"] | null;
        readonly "meeting": Kinds["zonedDatetime"] | null;
        readonly "stay": Kinds["period"] | null;
        readonly "cost": Kinds["money"] | null;
        readonly "parent": Kinds["id"] | Unavailable | null;
        readonly "owner": Kinds["id"] | Unavailable;
        readonly "serial": Kinds["number"];
        readonly "status": "open" | "done";
        readonly "related": readonly Kinds["id"][];
        readonly "photo": unknown;
      };
      create: {
        "subject": Kinds["string"];
        "body"?: Kinds["text"] | null;
        "count"?: Kinds["integer"];
        "price": Kinds["decimal"] | Decimal;
        "bytes"?: Kinds["bigint"] | null;
        "weight"?: Kinds["float"] | null;
        "urgent"?: Kinds["boolean"] | null;
        "kind": "bug" | "question";
        "day"?: Kinds["date"] | null;
        "hour"?: Kinds["time"] | null;
        "due"?: Kinds["datetime"] | null;
        "meeting"?: Kinds["zonedDatetime"] | null;
        "stay"?: Kinds["period"] | null;
        "cost"?: Kinds["money"] | Money | null;
        "parent"?: Kinds["id"] | Unavailable | null;
        "owner": Kinds["id"] | Unavailable;
        "related"?: readonly Kinds["id"][];
      };
      update: {
        "subject"?: Kinds["string"];
        "body"?: Kinds["text"] | null;
        "count"?: Kinds["integer"];
        "price"?: Kinds["decimal"] | Decimal;
        "bytes"?: Kinds["bigint"] | null;
        "weight"?: Kinds["float"] | null;
        "urgent"?: Kinds["boolean"] | null;
        "kind"?: "bug" | "question";
        "day"?: Kinds["date"] | null;
        "hour"?: Kinds["time"] | null;
        "due"?: Kinds["datetime"] | null;
        "meeting"?: Kinds["zonedDatetime"] | null;
        "stay"?: Kinds["period"] | null;
        "cost"?: Kinds["money"] | Money | null;
        "parent"?: Kinds["id"] | Unavailable | null;
        "owner"?: Kinds["id"] | Unavailable;
        "related"?: readonly Kinds["id"][] | { add: readonly Kinds["id"][]; remove?: readonly Kinds["id"][] } | { add?: readonly Kinds["id"][]; remove: readonly Kinds["id"][] };
      };
      numbers: "count" | "price" | "bytes";
      steps: {
        "close": Readonly<Record<string, never>>;
      };
      links: {
        readonly "children": readonly ["ticket"];
        readonly "owner": "core.member";
        readonly "parent": "ticket";
        readonly "related": readonly ["ticket"];
      };
    };
  }
}
`;
  assert.equal(await textOf(files, further), text);
  // The names of the files, and so their order, change nothing.
  assert.equal(
    await textOf(
      { "schema/a.json": files["schema/ticket.json"], "schema/b.json": files["schema/entry.json"] },
      further,
    ),
    text,
  );
});

test("RFC 46 rules 6 and 7: the text has each collection, that of a plugin and `core.member` too, by name", () => {
  const text = typesOf(model);
  assert.deepEqual(namesIn(text), [
    ...["attachment", "core.member", "csat.survey", "customer", "message", "note", "plan", "post"],
    ...["scan", "team", "thread", "ticket"],
  ]);
  assert.equal(typesOf({ ...model, collections: [...model.collections].reverse() }), text);
});

test("RFC 46 rule 6: an app without a collection has `core.member`", async () => {
  assert.deepEqual(namesIn(await textOf({})), ["core.member"]);
});

test("RFC 46 rule 7: no name and no option can end its text and become code", async () => {
  const option = 'a" } } evil(); /* */ // \\ \r\n\u2028\u2029';
  const safe = String.raw`"a\" } } evil(); /* */ // \\ \r\n\u2028\u2029"`;
  const text = await textOf({ "schema/a.json": collection("a", [field("kind", "enum", { options: [option] })]) });
  assert.ok(text.includes(`\n        readonly "kind": ${safe} | null;\n`), text);
  const [first, ...others] = model.collections;
  assert.ok(first);
  assert.ok(typesOf({ ...model, collections: [{ ...first, name: option }, ...others] }).includes(`\n    ${safe}: {\n`));
});
