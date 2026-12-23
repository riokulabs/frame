// The part of a helpdesk's model that RFC 2 shows as tables, written by hand: `ticket`, and `survey` of the plugin csat.
import type { Collection, Field, Model, Ref } from "@unpublished/schema";

export const app = (id: string): Ref => ({ owner: "app", id });
export const csat = (id: string): Ref => ({ owner: "csat", id });

const needed = { required: true, unique: false } as const;
const optional = { required: false, unique: false } as const;
const relation = (ref: Ref, name: string, target: Ref, rest: { required: boolean; unique: boolean }): Field => ({
  ...{ ...ref, name, type: "relation", target, global: false, onDelete: "restrict" },
  ...rest,
});

export const collection = (ref: Ref, name: string, fields: Field[], rest: Partial<Collection> = {}): Collection => ({
  ...{ ...ref, name, plural: `${name}s`, scope: "workspace", mode: "normal", extendable: true },
  ...{ fields, indexes: [], pointedAtBy: [] },
  ...rest,
});

const subject: Field = { ...app("fld_subject"), name: "subject", type: "string", max: 200, ...needed };
const priority: Field = {
  ...{ ...app("fld_priority"), name: "priority", type: "enum", options: ["low", "normal", "high"], default: "normal" },
  ...needed,
};
const status: Field = {
  ...{ ...app("fld_status"), name: "status", type: "state", initial: app("st_open"), transitions: [] },
  states: [
    { id: "st_open", name: "open", category: "active", effects: [] },
    { id: "st_done", name: "closed", category: "done", effects: ["locked"] },
  ],
};

export const ticket = collection(
  app("col_ticket"),
  "ticket",
  [
    { ...app("fld_number"), name: "number", type: "number", unique: true },
    ...[subject, priority],
    relation(app("fld_requester"), "requester", app("col_customer"), needed),
    relation(app("fld_team"), "team", app("col_team"), optional),
    relation(app("fld_assignee"), "assignee", { owner: "core", id: "col_member" }, optional),
    { ...app("fld_resolution"), name: "resolution", type: "text", required: false },
    status,
  ],
  {
    indexes: [
      [{ field: app("fld_team") }, { field: app("fld_status") }, { system: "updatedAt" }],
      [{ field: app("fld_requester") }, { system: "createdAt" }],
    ],
  },
);

export const survey = collection(csat("col_survey"), "csat.survey", [
  relation(csat("fld_ticket"), "ticket", app("col_ticket"), { required: true, unique: true }),
  { ...csat("fld_score"), name: "score", type: "integer", min: 1, max: 5, ...optional },
  { ...csat("fld_comment"), name: "comment", type: "text", required: false },
  { ...csat("fld_answered"), name: "answeredAt", type: "datetime", ...optional },
]);

const aName = (id: string): Field => ({ ...app(id), name: "name", type: "string", max: 100, ...needed });

export const modelOf = (...collections: Collection[]): Model => ({
  format: 1,
  hash: `sha256:${"0".repeat(64)}`, // Not the real one: RFC 13 rule 70 gives it.
  collections,
  core: [{ owner: "core", id: "col_member", name: "core.member", scope: "workspace", pointedAtBy: [] }],
});

export const model = modelOf(
  survey,
  collection(app("col_customer"), "customer", [aName("fld_cu_name")]),
  collection(app("col_team"), "team", [aName("fld_te_name")]),
  ticket,
);
