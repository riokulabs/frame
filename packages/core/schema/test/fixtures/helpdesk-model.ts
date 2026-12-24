// The model of a helpdesk, written by hand, with the plugin csat. It has the rare cases too:
// Cascade over three steps: scan -> attachment -> message -> ticket. In a circle: post -> thread -> post.
// `note` points with unlink to `message`, which a cascade deletes. `plan` is global and has a transition.
import type { Collection, Field, FieldRef, Model, Ref } from "@unpublished/schema";

const app = (id: string): Ref => ({ owner: "app", id });
const csat = (id: string): Ref => ({ owner: "csat", id });
const from = (collection: Ref, field: string): FieldRef => ({
  collection,
  field: { owner: collection.owner, id: field },
});
const base = (id: string, name: string, owner = "app") => ({ owner, id, name, personal: false });
const optional = { required: false, unique: false };
const cascade = (id: string, name: string, target: Ref, owner = "app"): Field => ({
  ...base(id, name, owner),
  type: "relation",
  target,
  global: false,
  onDelete: "cascade",
  required: true,
  unique: false,
});
const collection = (
  id: string,
  name: string,
  plural: string,
  fields: Field[],
  rest: Partial<Collection> = {},
): Collection => ({
  owner: "app",
  id,
  name,
  plural,
  scope: "workspace",
  mode: "normal",
  extendable: true,
  fields,
  indexes: [],
  pointedAtBy: [],
  ...rest,
});

export const model: Model = {
  format: 1,
  hash: `sha256:${"0".repeat(64)}`, // Not the real one: rule 70 gives it.
  collections: [
    collection(
      "col_attach",
      "attachment",
      "attachments",
      [
        cascade("fld_at_mes", "message", app("col_message1")),
        { ...base("fld_at_nam", "fileName"), type: "string", max: 200, required: true, unique: false },
      ],
      { pointedAtBy: [from(app("col_scan"), "fld_sc_att")] },
    ),
    collection(
      "col_csat_srv",
      "csat.survey",
      "surveys",
      [
        {
          ...base("fld_cs_tic", "ticket", "csat"),
          type: "relation",
          target: app("col_ticket01"),
          global: false,
          onDelete: "cascade",
          required: true,
          unique: true,
        },
        { ...base("fld_cs_sco", "score", "csat"), type: "integer", min: 1, max: 5, ...optional },
        { ...base("fld_cs_com", "comment", "csat"), type: "text", personal: true, required: false },
        { ...base("fld_cs_ans", "answeredAt", "csat"), type: "datetime", ...optional },
      ],
      { owner: "csat" },
    ),
    collection(
      "col_customer",
      "customer",
      "customers",
      [
        { ...base("fld_cu_nam", "name"), type: "string", max: 512, personal: true, required: true, unique: false },
        { ...base("fld_cu_pla", "plan"), type: "relation", target: app("col_plan"), global: true, ...optional },
      ],
      { title: app("fld_cu_nam"), pointedAtBy: [from(app("col_ticket01"), "fld_tk_req")] },
    ),
    collection(
      "col_message1",
      "message",
      "messages",
      [
        cascade("fld_ms_tic", "ticket", app("col_ticket01")),
        { ...base("fld_ms_bod", "body"), type: "text", required: true },
        { ...base("fld_ms_int", "internal"), type: "boolean", required: false, default: false },
      ],
      {
        mode: "append-only",
        extendable: false,
        indexes: [[{ field: app("fld_ms_tic") }, { system: "createdAt" }]],
        pointedAtBy: [from(app("col_attach"), "fld_at_mes"), from(app("col_note"), "fld_no_mes")],
      },
    ),
    collection("col_note", "note", "notes", [
      {
        ...base("fld_no_mes", "message"),
        type: "relation",
        target: app("col_message1"),
        global: false,
        onDelete: "unlink",
        ...optional,
      },
      { ...base("fld_no_tex", "text"), type: "text", required: true },
    ]),
    collection(
      "col_plan",
      "plan",
      "plans",
      [
        { ...base("fld_pl_nam", "name"), type: "string", max: 100, required: true, unique: true },
        {
          ...base("fld_pl_sta", "status"),
          type: "state",
          initial: app("st_pl_offered"),
          states: [
            { id: "st_pl_offered", name: "offered", category: "active", effects: [] },
            { id: "st_pl_withdrawn", name: "withdrawn", category: "done", effects: ["archived"] },
          ],
          transitions: [{ action: "withdraw", from: [app("st_pl_offered")], to: app("st_pl_withdrawn"), require: [] }],
        },
      ],
      { scope: "global", title: app("fld_pl_nam"), pointedAtBy: [from(app("col_customer"), "fld_cu_pla")] },
    ),
    collection("col_post", "post", "posts", [cascade("fld_po_thr", "thread", app("col_thread"))], {
      pointedAtBy: [from(app("col_thread"), "fld_th_fir")],
    }),
    collection("col_scan", "scan", "scans", [cascade("fld_sc_att", "attachment", app("col_attach"))]),
    collection(
      "col_team",
      "team",
      "teams",
      [{ ...base("fld_te_nam", "name"), type: "string", max: 100, required: true, unique: true }],
      { title: app("fld_te_nam"), pointedAtBy: [from(app("col_ticket01"), "fld_tk_tea")] },
    ),
    collection(
      "col_thread",
      "thread",
      "threads",
      [
        {
          ...base("fld_th_fir", "firstPost"),
          type: "relation",
          target: app("col_post"),
          global: false,
          onDelete: "cascade",
          ...optional,
        },
      ],
      { pointedAtBy: [from(app("col_post"), "fld_po_thr")] },
    ),
    collection(
      "col_ticket01",
      "ticket",
      "tickets",
      [
        { ...base("fld_tk_num", "number"), type: "number", unique: true },
        { ...base("fld_tk_sub", "subject"), type: "string", max: 200, required: true, unique: false },
        {
          ...base("fld_tk_pri", "priority"),
          type: "enum",
          options: ["low", "normal", "high"],
          default: "normal",
          required: true,
          unique: false,
        },
        {
          ...base("fld_tk_req", "requester"),
          type: "relation",
          target: app("col_customer"),
          global: false,
          onDelete: "restrict",
          required: true,
          unique: false,
        },
        {
          ...base("fld_tk_tea", "team"),
          type: "relation",
          target: app("col_team"),
          global: false,
          onDelete: "unlink",
          ...optional,
        },
        {
          ...base("fld_tk_asg", "assignee"),
          type: "relation",
          target: { owner: "core", id: "col_member" },
          global: false,
          onDelete: "unlink",
          ...optional,
        },
        { ...base("fld_tk_res", "resolution"), type: "text", required: false },
        {
          ...base("fld_tk_sta", "status"),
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
              require: [app("fld_tk_res")],
              event: "closed",
            },
            { action: "reopen", from: [app("st_wait"), app("st_done")], to: app("st_open"), require: [] },
          ],
        },
      ],
      {
        title: app("fld_tk_sub"),
        indexes: [
          [{ field: app("fld_tk_tea") }, { field: app("fld_tk_sta") }, { system: "updatedAt" }],
          [{ field: app("fld_tk_req") }, { system: "createdAt" }],
        ],
        pointedAtBy: [from(csat("col_csat_srv"), "fld_cs_tic"), from(app("col_message1"), "fld_ms_tic")],
      },
    ),
  ],
  core: [
    {
      owner: "core",
      id: "col_member",
      name: "core.member",
      scope: "workspace",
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
      pointedAtBy: [from(app("col_ticket01"), "fld_tk_asg")],
    },
  ],
};
