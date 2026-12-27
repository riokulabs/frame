// A model with a field of every type, and short ways to read a condition about its tickets.
import {
  type ConditionOptions,
  type ConditionRead,
  type Field,
  type Model,
  readCondition,
  readStored,
} from "@unpublished/schema";
import { collection, modelOf, named, pluginWith } from "../../merge/support/merge-files.ts";

const field = (name: string, type: string, rest: object = {}) => ({ id: `fld_${name}`, name, type, ...rest });
const state = (id: string, name: string) => ({ id, name, category: "active" });

const ticket = collection("ticket", [
  field("subject", "string", { max: 5 }),
  field("body", "text"),
  field("size", "integer", { min: 1, max: 5 }),
  field("number", "number"),
  field("views", "bigint"),
  field("price", "decimal", { precision: 4, scale: 2 }),
  field("score", "float"),
  field("urgent", "boolean"),
  field("due", "date"),
  field("at", "time"),
  field("seen", "datetime"),
  field("priority", "enum", { options: ["low", "high"] }),
  field("cost", "money"),
  field("visit", "zonedDatetime"),
  field("shift", "period"),
  field("customer", "relation", { target: "customer" }),
  field("assignee", "relation", { target: "core.member" }),
  field("status", "state", {
    initial: "open",
    states: [state("st_open", "open"), state("st_done", "closed")],
    transitions: [{ action: "close", from: ["open"], to: "closed" }],
  }),
]);
const customer = collection("customer", [
  field("title", "string"),
  field("tier", "enum", { options: ["gold"] }),
  field("stage", "state", { initial: "lead", states: [state("st_lead", "lead")], transitions: [] }),
]);
const task = collection("task", [
  field("ticket", "relation", { target: "ticket", onDelete: "cascade" }),
  field("done", "boolean"),
]);
export const survey = pluginWith(
  "csat",
  { "schema/survey.json": named("csat.survey", [field("about", "relation", { target: "ticket" })]) },
  { mayHold: ["ticket"] },
);

export const files = {
  "schema/ticket.json": ticket,
  "schema/customer.json": customer,
  "schema/task.json": task,
};
const merged = modelOf(files, [survey]);
const photo: Field = {
  ...{ owner: "app", id: "fld_photo", name: "photo", type: "file", required: false },
  ...{ kinds: ["png"], many: false, maxSize: 1, sizes: [], public: false },
};
const devices: Field = {
  ...{ owner: "app", id: "fld_devices", name: "devices", type: "relation", many: true },
  ...{ target: { owner: "app", id: "col_customer" }, global: false, onDelete: "unlink" },
};
const pointer = {
  ...{ collection: { owner: "app", id: "col_ticket" }, field: { owner: "app", id: "fld_devices" } },
  inverse: "used",
};
/** With a file and a relation to several records, which no schema file can describe yet. */
export const model: Model = {
  ...merged,
  collections: merged.collections.map((one) => {
    const added = one.id === "col_ticket" ? [photo, devices] : [];
    const pointers = one.id === "col_customer" ? [pointer] : [];
    return { ...one, fields: [...one.fields, ...added], pointedAtBy: [...one.pointedAtBy, ...pointers] };
  }),
};
export const app = (id: string) => ({ owner: "app", id });
export const about = app("col_ticket");

export const id = "0190a5c4-7b1e-7000-8000-0123456789ab";
export const filter: ConditionOptions = { kind: "filter" };
export const access: ConditionOptions = {
  kind: "access",
  params: {
    me: { type: "id", list: false },
    teams: { type: "id", list: true },
    word: { type: "string", list: false },
    client: { type: "relation", list: false },
    count: { type: "number", list: false },
    flag: { type: "enum", list: false },
    step: { type: "state", list: false },
  },
};

export const read = (input: unknown, options = filter, of: Model = model) => readCondition(of, about, input, options);
export const reread = (input: unknown, options = filter, of: Model = model) => readStored(of, about, input, options);

/** Each fault as its place and its text. */
export const faultsOf = (outcome: ConditionRead): string[][] =>
  outcome.ok ? [] : outcome.faults.map(({ field: place = "", message }) => [place, message]);

/** What comes out, or the faults, so that a test shows them. */
export const stored = (outcome: ConditionRead): unknown => (outcome.ok ? outcome.condition : faultsOf(outcome));
