// What TypeScript takes and refuses for each kind of field, with the text of `typesOf` (RFC 46 rules 15 to 21).
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { readModel } from "@unpublished/runtime";
import { type Field, typesOf } from "@unpublished/schema";
import { appWith } from "./support/example-app.ts";
import { compile, withSdk } from "./support/typescript.ts";

const collection = (name: string, fields: object[], more: object = {}) => ({
  [`schema/${name}.json`]: {
    ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace" },
    ...{ fields: fields.map((field) => ({ personal: false, ...field })), ...more },
  },
});
const field = (name: string, type: string, more: object = {}) => ({ id: `fld_${name}`, name, type, ...more });
const stateOf = (collection: string, more: object = {}) => ({
  ...field("status", "state", {
    initial: "open",
    transitions: [{ action: "close", from: ["open"], to: "done", ...more }],
  }),
  id: `fld_${collection}_status`,
  states: [
    { id: `st_${collection}_open`, name: "open", category: "active" },
    { id: `st_${collection}_done`, name: "done", category: "done" },
  ],
});
/** An option that would become code if it were not written as a text. */
const odd = 'it\'s "odd" */ \n';
const schema = {
  "app.config.json": { app: "helpdesk", plugins: [] },
  ...collection("customer", [
    field("name", "string", { max: 100, required: true }),
    { ...field("parent", "relation", { target: "customer" }), id: "fld_customer_parent" },
  ]),
  ...collection("note", [field("text", "text"), field("size", "integer")], { mode: "append-only" }),
  ...collection("light", [stateOf("light")]),
  ...collection("ticket", [
    field("subject", "string", { max: 100, required: true }),
    field("requester", "relation", { target: "customer", required: true }),
    field("body", "text"),
    field("count", "integer", { required: true, default: 1 }),
    field("price", "decimal", { precision: 10, scale: 2 }),
    field("cost", "money"),
    field("weight", "float"),
    field("kind", "enum", { options: ["bug", odd] }),
    field("serial", "number"),
    stateOf("ticket", { require: ["body"] }),
  ]),
};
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
const head = `import { type Collection, type CollectionName, type Data, Decimal, type FoundRecord, Money, type ReadCollection, type ReadData, type RecordValues } from "@unpublished/sdk";
declare const data: Data;
declare const read: ReadData;
declare const either: "customer" | "ticket";
const [tickets, customers, notes, lights, members] = [data.ticket, data.customer, data.note, data.light, data["core.member"]];
const ticket = await tickets.get("1");
const some = await tickets.get("1", { select: ["subject", "createdAt"] });
const good = { subject: "Printer", requester: "2" };
const whole = await tickets.get("1", { include: { requester: { select: ["name"], include: { parent: true } } } });
const { requester } = whole;
const kim = await customers.findOne({ name: "Kim" }, { include: { "ticket.requester": { select: ["subject"], where: { kind: "bug" }, limit: 5 } } });
`;
const right = [
  // Several links: IDs in the one record that was asked for, and records behind `include`.
  'const { related, moreHidden } = await tickets.get("1"); await tickets.update("1", { related }, { version: 1 }); [related[0]?.length, moreHidden?.length];',
  'await tickets.get("1", { select: ["related"] }).then(({ related }) => related.length); await tickets.findOne({ kind: "bug" }).then((one) => one?.related.length);',
  'for (const { related, moreHidden } of (await tickets.find({ include: { related: { select: ["subject"], where: { kind: "bug" }, limit: 5 } } })).records) [related.records[0]?.subject.length, related.more, moreHidden?.length];',
  "for await (const { related } of tickets.each({ include: { related: true } })) related.records[0]?.moreHidden;",
  'await tickets.get("1", { include: { related: { include: { related: true } } } }).then(({ related }) => related.records[0]?.related.records.length);',
  // What was found goes on into code of the app that takes any record.
  'const show = (one: FoundRecord) => one.id; const list = (all: readonly FoundRecord[]) => all.length; const values = (one: RecordValues) => one; await notes.find({}).then(({ records }) => [list(records), records.map(show), records.map(values)]); for await (const one of customers.each({ include: { "ticket.requester": { select: ["subject"] } } })) [show(one), values(one)];',
  'const fields = ["subject"] as const; await tickets.find({ select: fields }).then(({ records }) => records[0]?.subject.length);',
  'await tickets.find({ include: { requester: { select: ["name"], include: { parent: true } } } }).then(({ records: [one] }) => { if (one && !("unavailable" in one.requester)) { const { parent } = one.requester; if (parent !== null && !("unavailable" in parent)) parent.createdAt.length; } });',
  'await members.find({}).then(({ records }) => records[0]?.name?.length); for await (const { name } of read["core.member"].each({})) name?.length;',
  'await tickets.find({ where: { kind: "bug" }, sort: ["createdAt"] }).then(({ records: [one], next }) => [one?.subject.length, one?.body?.length, one?.restricted, next?.length]);',
  'await tickets.find({ select: ["subject"] }).then(({ records: [one] }) => [one?.subject.length, one?.id.length, one?.version]);',
  'await tickets.find({ select: ["body"], include: { requester: { select: ["name"] } } }).then(({ records: [one] }) => one && !("unavailable" in one.requester) && one.requester.name.length);',
  'for await (const { subject, status } of tickets.each({})) [subject.length, status === "done"];',
  'for await (const { subject } of read.ticket.each({ select: ["subject"], where: { field: "kind", op: "eq", value: "bug" } })) subject.length;',
  'for await (const one of customers.each({ include: { "ticket.requester": { select: ["subject"] } } })) one["ticket.requester"].records[0]?.subject.length;',
  'if (!("unavailable" in requester)) { const { name, parent } = requester; name.length; if (parent !== null && !("unavailable" in parent)) [parent.name.length, parent.createdAt.length]; }',
  "export const r4: [string, string | null] = [whole.subject, whole.body];",
  'export const r5: [string | undefined, boolean | undefined] = [kim?.["ticket.requester"].records[0]?.subject, kim?.["ticket.requester"].more];',
  'await tickets.get("1", { select: ["subject"], lock: true, include: { requester: {} } }).then(({ subject, requester }) => [subject.length, requester]);',
  'await read.ticket.find({ where: { kind: "bug" }, include: { requester: true } });',
  'for await (const { id } of customers.each({ include: { "ticket.requester": { sort: ["subject"] } } })) id.length;',
  'await members.get("1", { select: [] }).then(({ id }) => id.length);',
  "export const r1: [string, string, string | null, number] = [ticket.id, ticket.createdAt, ticket.createdBy, ticket.version];",
  'export const r2: [string | null, "open" | "done", number, readonly string[]] = [ticket.body, ticket.status, ticket.serial, ticket.related];',
  "export const r3: [string, string, number, string] = [some.id, some.createdAt, some.version, some.subject];",
  'await tickets.update("1", { requester: ticket.requester, related: ticket.related, cost: ticket.cost });',
  'if (typeof ticket.requester === "string") await customers.get(ticket.requester);',
  'await tickets.create({ ...good, id: "3" });',
  'await tickets.create({ ...good, body: null, count: 2, price: Decimal.from("1.5"), cost: Money.from({ amount: "1", currency: "EUR" }) });',
  'await tickets.create({ ...good, price: "1.5", cost: { amount: "1", currency: "EUR" }, related: ["1", "2"] });',
  'await tickets.update("1", { related: { add: ["1"] } }, { version: 1 });',
  'await tickets.update("1", { related: { remove: ["1"] } });',
  'await tickets.update("1", { related: { add: ["1"], remove: ["2"] } });',
  'await tickets.update("1", { related: [] });',
  'await tickets.add("1", { count: -1, price: "0.5" });',
  'await tickets.get("1", { lock: true }).then(({ subject }) => subject.length);',
  `await tickets.update("1", { kind: ${JSON.stringify('it\'s "odd" */ \n')} });`,
  'await notes.create({ text: "a" });',
  "await lights.create({});",
  'await lights.close("1"); await tickets.close("1", { body: "b" }, { version: 1 }).then(({ version }) => version);',
  'await tickets.update("1", {});',
  'const names = ["subject", "kind"] as const; await tickets.get("1", { select: names }).then(({ subject }) => subject.length);',
  'const load = (name: CollectionName) => (read[name] as ReadCollection).get("1"); await load("ticket").then(({ id, version }) => [id, version]);',
  'await members.get("1").then((member) => [member.id.length, member.name?.length]);',
  'await members.find({ where: { name: "Ana" } }).then(({ records }) => records.length); await members.history("1");',
  'await (data[either] as Collection).get("1").then(({ id, version, updatedAt }) => [id, version, updatedAt]);',
  'await read.ticket.get("1", { select: ["kind"] }).then(({ kind }) => kind === "bug");',
];
/** One mistake in each line. */
const wrong = [
  "await members.find({}).then(({ records }) => records[0]?.nam);",
  'await tickets.find({ select: ["subject"], where: { kind: "bugs" } });',
  'await tickets.find({ select: ["subject"] as string[] });',
  "for await (const { parent } of customers.each({ include: { parent: true } })) parent.name;",
  "await tickets.find({}).then(({ records }) => records[0]?.subjekt);",
  "for await (const { subjekt } of tickets.each({})) subjekt;",
  "await tickets.find({}).then(({ records }) => records[0]?.related);",
  "for await (const { related } of tickets.each({})) related;",
  'await tickets.find({ select: ["related"] });',
  'await tickets.get("1", { include: { related: true } }).then(({ related }) => related.records[0]?.related);',
  'await tickets.get("1", { include: { related: { select: ["related"] } } });',
  'await tickets.get("1", { include: { related: true } }).then(({ related }) => tickets.update("1", { related }));',
  // What `select` leaves out is not there.
  'await tickets.find({ select: ["subject"] }).then(({ records }) => records[0]?.body);',
  'for await (const { body } of tickets.each({ select: ["subject"] })) body;',
  'await tickets.find({ select: ["subjekt"] });',
  'for await (const { id } of tickets.each({ select: ["subjekt"] })) id;',
  "await tickets.find({ include: { requester: true } }).then(({ records }) => records[0]?.requester.name);",
  'for await (const { requester } of tickets.each({ include: { requester: { select: ["name"] } } })) if (!("unavailable" in requester)) requester.parent;',
  'await customers.find({ include: { "ticket.requester": { where: { kind: "bugs" } } } });',
  // What is hidden has to be asked for first, and the parent can be missing too.
  "requester.name;",
  'if (!("unavailable" in requester)) requester.parent.name;',
  'if (!("unavailable" in requester)) requester.createdAt;',
  'await tickets.get("1", { include: { subject: true } });',
  'await tickets.get("1", { include: { requester: false } });',
  'await tickets.get("1", { include: { requester: { select: ["subject"] } } });',
  'await tickets.get("1", { include: { requester: { where: { name: "Kim" } } } });',
  'await tickets.get("1", { include: { requester: { include: { requester: true } } } });',
  'await customers.findOne({ name: "Kim" }, { include: { "ticket.requester": { where: { kind: "bugs" } } } });',
  'await customers.findOne({ name: "Kim" }, { include: { "ticket.parent": true } });',
  'await notes.get("1", { include: { text: true } });',
  'await tickets.count({ kind: "bug" }, { include: { requester: true } });',
  "await tickets.find({ include: { subject: true } });",
  'await tickets.update("1", { requester });',
  'kim?.["ticket.requester"].records[0]?.body;',
  "ticket.subjekt;",
  "some.body;",
  'await tickets.get("1", { select: ["subjekt"] });',
  'await read.ticket.get("1", { select: ["subjekt"] });',
  // A list that is only known when the code runs could have any name in it.
  'await tickets.get("1", { select: ["subject"] as string[] });',
  "await read.ticket.create(good);",
  'await tickets.update("1", { subjekt: "Printer on fire" }, { version: 1 });',
  'await tickets.update("1", { kind: "bugs" });',
  'await tickets.create({ subject: "Printer" });',
  "await tickets.create({ ...good, subject: null });",
  'await tickets.update("1", { subject: null });',
  "await tickets.create({ ...good, count: null });",
  'await tickets.create({ ...good, status: "open" });',
  'await tickets.update("1", { status: "done" });',
  "await tickets.create({ ...good, serial: 1 });",
  'await tickets.update("1", { serial: 1 });',
  'await tickets.update("1", { id: "2" });',
  'await tickets.create({ ...good, createdAt: "2026-01-01T00:00:00Z" });',
  'await tickets.create({ ...good, photo: "1" });',
  "await tickets.create({ ...good, price: 1.5 });",
  'await tickets.create({ ...good, weight: "1.5" });',
  "await tickets.create({ ...good, related: null });",
  'await tickets.create({ ...good, related: { add: ["1"] } });',
  'await tickets.update("1", { related: {} });',
  "await customers.get(ticket.requester);",
  "ticket.body.length;",
  'ticket.subject = "Another";',
  'if (ticket.status === "closed") ticket.id;',
  'await tickets.add("1", { subject: 1 });',
  'await tickets.add("1", { weight: 1 });',
  'await customers.add("1", { name: 1 });',
  'await customers.add("1", {});',
  'await notes.update("1", { text: "b" });',
  'await notes.add("1", { size: 1 });',
  'await members.get("1").then((member) => member["user"]);',
  'await members.get("1").then((member) => member.name.length);',
  'await members.create({ name: "a" });',
  'await members.update("1", { name: "a" });',
  'await members.add("1", { name: 1 });',
  'await members.delete("1");',
  'await members.get("1", { lock: true });',
  'await lights.update("1", { anything: 1 });',
  'await lights.open("1");',
  'await tickets.close("1", { subject: "b" });',
  'await data[either].get("1").then(({ subject }) => subject);',
];

test("RFC 46 rules 15 to 21: right uses of every kind of field compile, and each wrong one is refused at its line", async () => {
  const app = await appWith({ ...schema, "right.ts": head + right.join("\n"), "wrong.ts": head + wrong.join("\n") });
  await withSdk(app);
  const read = await readModel(app);
  assert.ok(read.ok, JSON.stringify(read));
  const collections = read.value.model.collections.map((one) =>
    one.name === "ticket" ? { ...one, fields: [...one.fields, ...further] } : one,
  );
  await mkdir(join(app, ".types"));
  await writeFile(join(app, ".types/app.d.ts"), typesOf({ ...read.value.model, collections }));
  const first = head.split("\n").length;
  const errors = await compile(app);
  const useOf = (error: string) => wrong[Number(/^wrong\.ts\((\d+),/.exec(error)?.[1]) - first] ?? error;
  assert.deepEqual([...new Set(errors.map(useOf))], wrong);
  // Whoever reads the error learns which field it is about.
  const said = (use: string) => errors.filter((error) => useOf(error) === use).join("\n");
  assert.match(said('await tickets.update("1", { subjekt: "Printer on fire" }, { version: 1 });'), /'subjekt'/);
  assert.match(said('await tickets.create({ subject: "Printer" });'), /Property '"requester"' is missing/);
});
