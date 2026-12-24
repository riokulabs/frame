import assert from "node:assert/strict";
import { test } from "node:test";
import { type Column, type Engine, type StoredNames, tablesOf } from "@unpublished/database";
import type { Field, Model, Ref } from "@unpublished/schema";
import { app, collection, csat, model, modelOf, survey, ticket } from "../fixtures/helpdesk-model.ts";

const tables = (engine: Engine, of: Model, names?: StoredNames) => {
  const built = tablesOf(engine, of, names);
  assert.ok(built.ok, JSON.stringify(built));
  return built.tables;
};
const columnsOf = (engine: Engine, of: Model, table: string) =>
  tables(engine, of).find(({ name }) => name === table)?.columns;

type Rest = Pick<Column, "field" | "default">;
const needed = (name: string, form: Column["form"], type: string, rest: Rest = {}): Column => ({
  ...{ name, form, type, required: true },
  ...rest,
});
const empty = (name: string, form: Column["form"], type: string, rest: Rest = {}): Column => ({
  ...needed(name, form, type, rest),
  required: false,
});
const systemColumns = (moment: string) => [
  needed("workspace_id", "id", "uuid"),
  needed("id", "id", "uuid"),
  needed("version", "integer", "bigint"),
  needed("edit_version", "integer", "bigint"),
  needed("created_at", "datetime", moment),
  empty("created_by", "id", "uuid"),
  needed("updated_at", "datetime", moment),
  empty("updated_by", "id", "uuid"),
];

test("RFC 17 rules 1 and 3: one table for each collection, one behind it for its folded texts, and sys_member", () => {
  assert.deepEqual(
    tables("postgres", model)
      .slice(0, 8) // Those behind them are in system.test.ts.
      .map(({ name, collection: of }) => [name, of]),
    [
      ["csat__survey", csat("col_survey")],
      ["customer", app("col_customer")],
      ["sys_fold1_customer_068e0e66e4", app("col_customer")],
      ["team", app("col_team")],
      ["sys_fold1_team_a505259b9f", app("col_team")],
      ["ticket", app("col_ticket")],
      ["sys_fold1_ticket_9d63f9365f", app("col_ticket")],
      ["sys_member", { owner: "core", id: "col_member" }],
    ],
  );
});

test("RFC 17 rules 4 to 9: the columns of ticket", () => {
  const expected = (moment: string, long: string, collate: string) => [
    ...systemColumns(moment),
    needed("number", "integer", "bigint", { field: app("fld_number") }),
    needed("subject", "text", `varchar(512) ${collate}`, { field: app("fld_subject") }),
    needed("priority", "text", `varchar(64) ${collate}`, { field: app("fld_priority"), default: "normal" }),
    needed("requester_id", "id", "uuid", { field: app("fld_requester") }),
    empty("team_id", "id", "uuid", { field: app("fld_team") }),
    empty("assignee_id", "id", "uuid", { field: app("fld_assignee") }),
    empty("resolution", "text", `${long} ${collate}`, { field: app("fld_resolution") }),
    needed("status", "text", `varchar(64) ${collate}`, { field: app("fld_status"), default: "st_open" }),
  ];
  assert.deepEqual(columnsOf("postgres", model, "ticket"), expected("timestamptz(3)", "text", 'COLLATE "C"'));
  assert.deepEqual(
    columnsOf("mariadb", model, "ticket"),
    expected("datetime(3)", "mediumtext", "COLLATE utf8mb4_nopad_bin"),
  );
});

test("RFC 17 rules 4 to 9: the columns of a plugin's survey", () => {
  const expected = (moment: string, long: string) => [
    ...systemColumns(moment),
    needed("ticket_id", "id", "uuid", { field: csat("fld_ticket") }),
    empty("score", "integer", "bigint", { field: csat("fld_score") }),
    empty("comment", "text", long, { field: csat("fld_comment") }),
    empty("answered_at", "datetime", moment, { field: csat("fld_answered") }),
  ];
  assert.deepEqual(columnsOf("postgres", model, "csat__survey"), expected("timestamptz(3)", 'text COLLATE "C"'));
  assert.deepEqual(
    columnsOf("mariadb", model, "csat__survey"),
    expected("datetime(3)", "mediumtext COLLATE utf8mb4_nopad_bin"),
  );
});

test("RFC 17 rules 7 and 11, RFC 50 rule 4: a member who left has no user, and keeps the row", () => {
  const expected = (moment: string, collate: string) => [
    ...systemColumns(moment),
    empty("user_id", "id", "uuid"),
    needed("kind", "text", `varchar(16) ${collate}`),
    needed("state", "text", `varchar(16) ${collate}`),
    empty("name", "text", `varchar(512) ${collate}`, { field: { owner: "core", id: "fld_name" } }),
  ];
  assert.deepEqual(columnsOf("postgres", model, "sys_member"), expected("timestamptz(3)", 'COLLATE "C"'));
  assert.deepEqual(columnsOf("mariadb", model, "sys_member"), expected("datetime(3)", "COLLATE utf8mb4_nopad_bin"));
});

const C = 'COLLATE "C"';
const bin = "COLLATE utf8mb4_nopad_bin";
type Of<F> = F extends { type: infer T } ? Omit<F, keyof Ref | "name" | "required"> & { type: T } : never;
type Row = [
  definition: Of<Field>,
  form: Column["form"],
  postgres: string,
  mariadb: string,
  defaults?: [postgres: string | number | boolean, mariadb: string | number | boolean],
];
const one = { unique: false } as const;
/** Every type that has one column, with a default where it may have one. */
const single: Record<string, Row> = {
  string: [{ type: "string", max: 9, default: "it's", ...one }, "text", `varchar(512) ${C}`, `varchar(512) ${bin}`],
  text: [{ type: "text", default: "long" }, "text", `text ${C}`, `mediumtext ${bin}`],
  integer: [{ type: "integer", default: 0, ...one }, "integer", "bigint", "bigint", [0, 0]],
  decimal: [
    { type: "decimal", precision: 12, scale: 2, default: "1.50", ...one },
    ...(["decimal", "numeric(12,2)", "decimal(12,2)"] as const),
    ["1.50", "1.50"],
  ],
  bigint: [{ type: "bigint", default: "9", ...one }, "bigint", "bigint", "bigint", ["9", "9"]],
  float: [{ type: "float", default: 0.5 }, "float", "double precision", "double", [0.5, 0.5]],
  boolean: [{ type: "boolean", default: false }, "boolean", "boolean", "boolean", [false, false]],
  date: [{ type: "date", default: "2026-12-23", ...one }, "date", "date", "date", ["2026-12-23", "2026-12-23"]],
  time: [{ type: "time", default: "10:00:00", ...one }, "time", "time(0)", "time(0)", ["10:00:00", "10:00:00"]],
  datetime: [
    { type: "datetime", default: "2026-12-23T10:00:00.5Z", ...one },
    ...(["datetime", "timestamptz(3)", "datetime(3)"] as const),
    ["2026-12-23T10:00:00.5Z", "2026-12-23T10:00:00.5"],
  ],
  enum: [
    { type: "enum", options: ["a", "b"], default: "b", ...one },
    ...(["text", `varchar(64) ${C}`, `varchar(64) ${bin}`] as const),
    ["b", "b"],
  ],
};
const twice = (id: string, of: Of<Field>): Field[] =>
  [true, false].map((required) => {
    const name = `${id}${required ? "Needed" : "Free"}`;
    return { ...app(`fld_${name}`), name, required, ...of } as Field;
  });

test("RFC 17 rules 6, 8 and 9: every type with one column, required and not", () => {
  const fields = Object.entries(single).flatMap(([id, [definition]]) => twice(id, definition));
  const of = modelOf(collection(app("col_all"), "all", fields));
  for (const engine of ["postgres", "mariadb"] as const) {
    const at = engine === "postgres" ? 0 : 1;
    const expected = Object.entries(single).flatMap(([id, [, form, postgres, mariadb, defaults]]) => {
      const type = [postgres, mariadb][at] ?? "";
      const value = defaults?.[at];
      const rest = (field: Ref): Rest => ({ field, ...(value === undefined ? {} : { default: value }) });
      return [
        needed(`${id}_needed`, form, type, rest(app(`fld_${id}Needed`))),
        empty(`${id}_free`, form, type, rest(app(`fld_${id}Free`))),
      ];
    });
    assert.deepEqual(columnsOf(engine, of, "all")?.slice(8), expected, engine);
  }
});

test("RFC 17 rules 6, 8 and 9: a type with several columns has no default, and a period needs only its start", () => {
  const price = { amount: "1.00", currency: "EUR" };
  const zoned = { local: "2026-12-23T10:00:00", zone: "Europe/Berlin" };
  const of = modelOf(
    collection(app("col_all"), "all", [
      ...twice("price", { type: "money", default: price }),
      ...twice("open", { type: "period", default: { start: "2026-12-23T10:00:00Z", end: null } }),
      ...twice("call", { type: "zonedDatetime", default: zoned }),
    ]),
  );
  const expected = (amount: string, moment: string, local: string, collate: string) => {
    const field = (id: string) => ({ field: app(`fld_${id}`) });
    return [
      needed("price_needed_amount", "decimal", amount, field("priceNeeded")),
      needed("price_needed_currency", "text", `char(3) ${collate}`, field("priceNeeded")),
      empty("price_free_amount", "decimal", amount, field("priceFree")),
      empty("price_free_currency", "text", `char(3) ${collate}`, field("priceFree")),
      needed("open_needed_start", "datetime", moment, field("openNeeded")),
      empty("open_needed_end", "datetime", moment, field("openNeeded")),
      empty("open_free_start", "datetime", moment, field("openFree")),
      empty("open_free_end", "datetime", moment, field("openFree")),
      needed("call_needed_local", "localDatetime", local, field("callNeeded")),
      needed("call_needed_zone", "text", `varchar(64) ${collate}`, field("callNeeded")),
      needed("call_needed_utc", "datetime", moment, field("callNeeded")),
      empty("call_free_local", "localDatetime", local, field("callFree")),
      empty("call_free_zone", "text", `varchar(64) ${collate}`, field("callFree")),
      empty("call_free_utc", "datetime", moment, field("callFree")),
    ];
  };
  assert.deepEqual(
    columnsOf("postgres", of, "all")?.slice(8),
    expected("numeric(19,4)", "timestamptz(3)", "timestamp(3)", C),
  );
  assert.deepEqual(
    columnsOf("mariadb", of, "all")?.slice(8),
    expected("decimal(19,4)", "datetime(3)", "datetime(3)", bin),
  );
});

test("RFC 17 rule 3: what was renamed keeps its first name", () => {
  // `subject` was `title`, then `headline`. Whoever keeps the names gives the first.
  const first = new Map([
    ["csat col_survey", "csat.rating"],
    ["csat col_survey fld_answered", "repliedAt"],
    ["app col_ticket", "request"],
    ["app col_ticket fld_subject", "title"],
    ["app col_ticket fld_team", "crew"],
  ]);
  const names: StoredNames = (of, field) => first.get([of.owner, of.id, field?.id].filter(Boolean).join(" "));
  const [rating, request] = tables("postgres", modelOf(survey, ticket), names);
  assert.deepEqual(
    [rating?.name, rating?.columns.slice(8).map(({ name }) => name)],
    ["csat__rating", ["ticket_id", "score", "comment", "replied_at"]],
  );
  assert.deepEqual(
    [request?.name, request?.columns.slice(8).map(({ name }) => name)],
    ["request", ["number", "title", "priority", "requester_id", "crew_id", "assignee_id", "resolution", "status"]],
  );
});

test("RFC 17 rule 6: a renamed state changes no column", () => {
  const renamed = ticket.fields.map((field) =>
    field.type === "state" ? { ...field, states: field.states.map((state) => ({ ...state, name: "new" })) } : field,
  );
  assert.deepEqual(tables("postgres", modelOf({ ...ticket, fields: renamed })), tables("postgres", modelOf(ticket)));
});

test("RFC 17 rule 2: a field for files and a relation to several records are refused, each by its name", () => {
  const photos: Field = {
    ...{ ...app("fld_photos"), name: "photos", type: "file", kinds: ["jpg"], maxSize: 100, sizes: [] },
    ...{ many: false, public: false, required: true },
  };
  const devices: Field = {
    ...{ ...app("fld_devices"), name: "devices", type: "relation", many: true, target: app("col_note") },
    ...{ global: false, onDelete: "restrict" },
  };
  const note = collection(app("col_note"), "note", [photos, devices]);
  const problem = (what: string, place: string) => ({
    code: "database.unsupported_collection",
    message: `The field ${what}. The framework cannot store that yet.`,
    where: [{ place: `note: fields: ${place}` }],
    fix: "Wait with this field, and remove it.",
  });
  assert.deepEqual(tablesOf("postgres", modelOf(note)), {
    ok: false,
    problems: [
      problem("photos of note holds files", "photos: type"),
      problem("devices of note points to several records", "devices: many"),
    ],
  });
});

test("RFC 17 rule 2: a global collection, and each relation to one, are refused together", () => {
  const toPlan = (id: string, name: string): Field => ({
    ...{ ...app(id), name, type: "relation", target: app("col_plan"), global: true },
    ...{ required: false, unique: false },
  });
  const plan = collection(app("col_plan"), "plan", [toPlan("fld_before", "before")], { scope: "global" });
  const customer = collection(app("col_customer"), "customer", [toPlan("fld_plan", "plan")]);
  assert.deepEqual(tablesOf("mariadb", modelOf(customer, plan)), {
    ok: false,
    problems: [
      {
        code: "database.unsupported_collection",
        message: "The field plan of customer points to a global collection. The framework cannot store that yet.",
        where: [{ place: "customer: fields: plan: target" }],
        fix: 'Give the collection it points to the scope "workspace", or remove the field.',
      },
      {
        code: "database.unsupported_collection",
        message: "The collection plan is global. The framework cannot make a table for a global collection yet.",
        where: [{ place: "plan: scope" }],
        fix: 'Give plan the scope "workspace".',
      },
      {
        code: "database.unsupported_collection",
        message: "The field before of plan points to a global collection. The framework cannot store that yet.",
        where: [{ place: "plan: fields: before: target" }],
        fix: 'Give the collection it points to the scope "workspace", or remove the field.',
      },
    ],
  });
});
