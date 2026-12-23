// A part of the helpdesk's model, written by hand, with the plugin csat. `plan` is global.
import type { Collection, Field, Model, Ref } from "@unpublished/schema";

export const app = (id: string): Ref => ({ owner: "app", id });
const base = (name: string, owner = "app") => ({ owner, id: `fld_${name.toLowerCase()}`, name });
const optional = { required: false, unique: false } as const;
const needed = { required: true, unique: false } as const;
const relation = (name: string, target: Ref, isNeeded: boolean, owner = "app"): Field => ({
  ...base(name, owner),
  ...{ type: "relation", target, global: false, onDelete: "restrict", required: isNeeded, unique: false },
});

export const collection = (name: string, fields: Field[], rest: Partial<Collection> = {}): Collection => ({
  ...{ owner: "app", id: `col_${name}`, name, plural: `${name}s`, scope: "workspace", mode: "normal" },
  ...{ extendable: true, fields, indexes: [], pointedAtBy: [] },
  ...rest,
});
export const modelOf = (collections: Collection[]): Model => ({
  format: 1,
  hash: `sha256:${"0".repeat(64)}`,
  collections,
  core: [{ owner: "core", id: "col_member", name: "core.member", scope: "workspace", pointedAtBy: [] }],
});

export const ticket = collection("ticket", [
  { ...base("number"), type: "number", unique: true },
  { ...base("subject"), type: "string", max: 200, ...needed },
  { ...base("priority"), type: "enum", options: ["low", "normal", "high"], default: "normal", ...needed },
  relation("requester", app("col_customer"), true),
  relation("assignee", { owner: "core", id: "col_member" }, false),
  { ...base("resolution"), type: "text", required: false },
  {
    ...base("status"),
    type: "state",
    initial: app("st_open"),
    states: [
      { id: "st_open", name: "open", category: "active", effects: [] },
      { id: "st_wait", name: "waiting", category: "waiting", effects: [] },
      { id: "st_done", name: "closed", category: "done", effects: ["locked"] },
    ],
    transitions: [
      { action: "wait", from: [app("st_open")], to: app("st_wait"), require: [] },
      {
        action: "close",
        from: [app("st_open"), app("st_wait")],
        to: app("st_done"),
        require: [app("fld_resolution")],
        event: "closed",
      },
      { action: "reopen", from: [app("st_wait"), app("st_done")], to: app("st_open"), require: [] },
    ],
  },
]);
const customer = collection("customer", [{ ...base("name"), type: "string", max: 512, ...needed }]);
const message = collection(
  "message",
  [
    relation("ticket", app("col_ticket"), true),
    { ...base("body"), type: "text", required: true },
    { ...base("internal"), type: "boolean", required: false, default: false },
  ],
  { mode: "append-only", extendable: false },
);
const plan = collection(
  "plan",
  [
    { ...base("name"), type: "string", max: 100, required: true, unique: true },
    {
      ...base("status"),
      type: "state",
      initial: app("st_offered"),
      states: [
        { id: "st_offered", name: "offered", category: "active", effects: [] },
        { id: "st_withdrawn", name: "withdrawn", category: "done", effects: ["archived"] },
      ],
      transitions: [{ action: "withdraw", from: [app("st_offered")], to: app("st_withdrawn"), require: [] }],
    },
  ],
  { scope: "global" },
);
const survey = collection(
  "csat.survey",
  [
    relation("ticket", app("col_ticket"), true, "csat"),
    { ...base("score", "csat"), type: "integer", min: 1, max: 5, ...optional },
  ],
  { owner: "csat", id: "col_survey", plural: "surveys" },
);

export const model = modelOf([survey, customer, message, plan, ticket]);
