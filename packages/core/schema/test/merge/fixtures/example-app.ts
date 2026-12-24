// The four files of the example app, and the model that they give, written by hand (RFC 1, RFC 13 rules 64 to 70).
import type { Field, FieldRef, Model, Ref } from "@unpublished/schema";

export const customer = {
  format: 1,
  id: "col_customer",
  name: "customer",
  plural: "customers",
  scope: "workspace",
  title: "name",
  fields: [
    { id: "fld_cu_nam", name: "name", type: "string", required: true, personal: true },
    { id: "fld_cu_vip", name: "vip", type: "boolean", personal: false },
  ],
};

export const message = {
  format: 1,
  id: "col_message1",
  name: "message",
  plural: "messages",
  scope: "workspace",
  mode: "append-only",
  fields: [
    { id: "fld_ms_tic", name: "ticket", type: "relation", target: "ticket", required: true, onDelete: "cascade" },
    { id: "fld_ms_bod", name: "body", type: "text", required: true },
    { id: "fld_ms_int", name: "internal", type: "boolean", default: false },
  ],
  indexes: [["ticket", "createdAt"]],
};

export const team = {
  format: 1,
  id: "col_team",
  name: "team",
  plural: "teams",
  scope: "workspace",
  extendable: false,
  fields: [{ id: "fld_te_nam", name: "name", type: "string", max: 100, required: true, unique: true }],
};

export const ticket = {
  format: 1,
  id: "col_ticket01",
  name: "ticket",
  plural: "tickets",
  scope: "workspace",
  title: "subject",
  fields: [
    { id: "fld_tk_num", name: "number", type: "number", unique: true },
    { id: "fld_tk_sub", name: "subject", type: "string", max: 200, required: true },
    { id: "fld_tk_pri", name: "priority", type: "enum", options: ["low", "normal", "high"], default: "normal" },
    {
      ...{ id: "fld_tk_req", name: "requester", type: "relation", target: "customer" },
      ...{ required: true, onDelete: "restrict" },
    },
    { id: "fld_tk_tea", name: "team", type: "relation", target: "team", onDelete: "unlink" },
    { id: "fld_tk_asg", name: "assignee", type: "relation", target: "core.member", onDelete: "unlink" },
    { id: "fld_tk_res", name: "resolution", type: "text" },
    {
      ...{ id: "fld_tk_sta", name: "status", type: "state", initial: "open" },
      states: [
        { id: "st_open", name: "open", category: "active" },
        { id: "st_wait", name: "waiting", category: "waiting" },
        { id: "st_done", name: "closed", category: "done", effects: ["locked"] },
      ],
      transitions: [
        { action: "wait", from: ["open"], to: "waiting" },
        { action: "close", from: ["open", "waiting"], to: "closed", require: ["resolution"], event: "closed" },
        { action: "reopen", from: ["waiting", "closed"], to: "open" },
      ],
    },
  ],
  indexes: [
    ["team", "status", "updatedAt"],
    ["requester", "createdAt"],
  ],
};

export const exampleFiles = {
  "schema/customer.json": customer,
  "schema/message.json": message,
  "schema/team.json": team,
  "schema/ticket.json": ticket,
};

const app = (id: string): Ref => ({ owner: "app", id });
const from = (collection: string, field: string): FieldRef => ({ collection: app(collection), field: app(field) });
const plain = { required: false, unique: false };

const ticketFields: Field[] = [
  { ...app("fld_tk_num"), name: "number", type: "number", unique: true },
  { ...app("fld_tk_sub"), name: "subject", type: "string", max: 200, required: true, unique: false },
  {
    ...{ ...app("fld_tk_pri"), name: "priority", ...plain },
    ...{ type: "enum", options: ["low", "normal", "high"], default: "normal" },
  },
  {
    ...{ ...app("fld_tk_req"), name: "requester", required: true, unique: false },
    ...{ type: "relation", target: app("col_customer"), global: false, onDelete: "restrict" },
  },
  {
    ...{ ...app("fld_tk_tea"), name: "team", ...plain },
    ...{ type: "relation", target: app("col_team"), global: false, onDelete: "unlink" },
  },
  {
    ...{ ...app("fld_tk_asg"), name: "assignee", ...plain },
    ...{ type: "relation", target: { owner: "core", id: "col_member" }, global: false, onDelete: "unlink" },
  },
  { ...app("fld_tk_res"), name: "resolution", type: "text", required: false },
  {
    ...{ ...app("fld_tk_sta"), name: "status", type: "state", initial: app("st_open") },
    states: [
      { id: "st_open", name: "open", category: "active", effects: [] },
      { id: "st_wait", name: "waiting", category: "waiting", effects: [] },
      { id: "st_done", name: "closed", category: "done", effects: ["locked"] },
    ],
    transitions: [
      { action: "wait", from: [app("st_open")], to: app("st_wait"), require: [] },
      {
        ...{ action: "close", from: [app("st_open"), app("st_wait")], to: app("st_done") },
        ...{ require: [app("fld_tk_res")], event: "closed" },
      },
      { action: "reopen", from: [app("st_wait"), app("st_done")], to: app("st_open"), require: [] },
    ],
  },
];

export const exampleModel: Model = {
  format: 1,
  // Calculated once with another program from the rest of this model, by rules 32 and 70.
  hash: "sha256:e0518d77b3d333faeef9aef944a4dc1f9c9f22b37ba70c8ff89a09bc4b959cc0",
  collections: [
    {
      ...{ ...app("col_customer"), name: "customer", plural: "customers", scope: "workspace" },
      ...{ mode: "normal", extendable: true, title: app("fld_cu_nam") },
      fields: [
        {
          ...{ ...app("fld_cu_nam"), name: "name", personal: true },
          ...{ type: "string", max: 512, required: true, unique: false },
        },
        { ...app("fld_cu_vip"), name: "vip", personal: false, type: "boolean", required: false },
      ],
      indexes: [],
      pointedAtBy: [from("col_ticket01", "fld_tk_req")],
    },
    {
      ...{ ...app("col_message1"), name: "message", plural: "messages", scope: "workspace" },
      ...{ mode: "append-only", extendable: false },
      fields: [
        {
          ...{ ...app("fld_ms_tic"), name: "ticket", required: true, unique: false },
          ...{ type: "relation", target: app("col_ticket01"), global: false, onDelete: "cascade" },
        },
        { ...app("fld_ms_bod"), name: "body", type: "text", required: true },
        { ...app("fld_ms_int"), name: "internal", type: "boolean", required: false, default: false },
      ],
      indexes: [[{ field: app("fld_ms_tic") }, { system: "createdAt" }]],
      pointedAtBy: [],
    },
    {
      ...{ ...app("col_team"), name: "team", plural: "teams", scope: "workspace" },
      ...{ mode: "normal", extendable: false },
      fields: [{ ...app("fld_te_nam"), name: "name", type: "string", max: 100, required: true, unique: true }],
      indexes: [],
      pointedAtBy: [from("col_ticket01", "fld_tk_tea")],
    },
    {
      ...{ ...app("col_ticket01"), name: "ticket", plural: "tickets", scope: "workspace" },
      ...{ mode: "normal", extendable: true, title: app("fld_tk_sub") },
      fields: ticketFields,
      indexes: [
        [{ field: app("fld_tk_tea") }, { field: app("fld_tk_sta") }, { system: "updatedAt" }],
        [{ field: app("fld_tk_req") }, { system: "createdAt" }],
      ],
      pointedAtBy: [from("col_message1", "fld_ms_tic")],
    },
  ],
  core: [
    {
      ...{ owner: "core", id: "col_member", name: "core.member", scope: "workspace" },
      ...{
        plural: "members",
        mode: "normal",
        extendable: false,
        title: { owner: "core", id: "fld_name" },
        indexes: [],
      },
      fields: [
        {
          ...{ owner: "core", id: "fld_name", name: "name", type: "string", max: 512 },
          ...{ required: false, unique: false, personal: true },
        },
      ],
      pointedAtBy: [from("col_ticket01", "fld_tk_asg")],
    },
  ],
};
