import assert from "node:assert/strict";
import { test } from "node:test";
import { type Item, type Plain, plainOf } from "@unpublished/conditions";
import { paramsOf, type Ref, readCondition } from "@unpublished/schema";
import { whereOf } from "../../src/conditions/conditions.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import {
  check,
  compare,
  label,
  model,
  ofTicket,
  storedFor,
  tables,
  tasksOfTicket,
  textOf,
} from "../support/conditions.ts";
import { builders } from "../support/statements.ts";

test("RFC 21 rules 27 and 28: a relation both ways, each table tied to the workspace of the one around it", () => {
  const open: Plain = { field: app("fld_status"), op: "eq", form: "text", value: "st_open" };
  check({
    "a relation field": [
      { ...ofTicket, some: open },
      'exists (select "sys_r1"."id" from "ticket" as "sys_r1" where "sys_r1"."workspace_id" = "t"."workspace_id" ' +
        'and "sys_r1"."id" = "t"."ticket_id" and "sys_r1"."status" = $2)',
      "exists (select `sys_r1`.`id` from `ticket` as `sys_r1` where `sys_r1`.`workspace_id` = `t`.`workspace_id` " +
        "and `sys_r1`.`id` = `t`.`ticket_id` and `sys_r1`.`status` = ?)",
      "st_open",
    ],
    "from the other side": [
      {
        relation: { from: { collection: app("col_task"), field: app("fld_parent") } },
        ...{ collection: app("col_task"), none: { and: [] } },
      },
      'not exists (select "sys_r1"."id" from "task" as "sys_r1" where "sys_r1"."workspace_id" = "t"."workspace_id" ' +
        'and "sys_r1"."parent_id" = "t"."id" and true)',
      "not exists (select `sys_r1`.`id` from `task` as `sys_r1` where `sys_r1`.`workspace_id` = `t`.`workspace_id` " +
        "and `sys_r1`.`parent_id` = `t`.`id` and true)",
    ],
  });
});

test("RFC 21 rule 28: three relations deep and back to the start, and beside each other, every table has its own name", () => {
  const deep: Plain = { ...ofTicket, some: { ...tasksOfTicket, none: { ...ofTicket, some: { and: [] } } } };
  check({
    deep: [
      deep,
      'exists (select "sys_r1"."id" from "ticket" as "sys_r1" where "sys_r1"."workspace_id" = "t"."workspace_id" ' +
        'and "sys_r1"."id" = "t"."ticket_id" and not exists (select "sys_r2"."id" from "task" as "sys_r2" ' +
        'where "sys_r2"."workspace_id" = "sys_r1"."workspace_id" and "sys_r2"."ticket_id" = "sys_r1"."id" ' +
        'and exists (select "sys_r3"."id" from "ticket" as "sys_r3" where "sys_r3"."workspace_id" = ' +
        '"sys_r2"."workspace_id" and "sys_r3"."id" = "sys_r2"."ticket_id" and true)))',
      "exists (select `sys_r1`.`id` from `ticket` as `sys_r1` where `sys_r1`.`workspace_id` = `t`.`workspace_id` " +
        "and `sys_r1`.`id` = `t`.`ticket_id` and not exists (select `sys_r2`.`id` from `task` as `sys_r2` " +
        "where `sys_r2`.`workspace_id` = `sys_r1`.`workspace_id` and `sys_r2`.`ticket_id` = `sys_r1`.`id` " +
        "and exists (select `sys_r3`.`id` from `ticket` as `sys_r3` where `sys_r3`.`workspace_id` = " +
        "`sys_r2`.`workspace_id` and `sys_r3`.`id` = `sys_r2`.`ticket_id` and true)))",
    ],
  });
  const [beside] = textOf("postgres", { or: [deep, { ...ofTicket, some: { and: [] } }] });
  assert.deepEqual(beside.match(/(?<= as )"\w+"/g), ['"sys_r1"', '"sys_r2"', '"sys_r3"', '"sys_r4"']);
});

test("RFC 21: a condition from outside, all the way to its text", () => {
  const read = (kind: "filter" | "access", input: unknown) => {
    const outcome = readCondition(model, app("col_ticket"), input, { kind });
    assert.ok(outcome.ok, JSON.stringify(outcome));
    const plain = plainOf(outcome.checked, () => ({ and: [] }));
    const at = { tables, collection: app("col_ticket"), name: "ticket" };
    const query = builders.postgres.selectFrom("ticket").select("id");
    const { sql, parameters } = query.where(whereOf(at, plain, storedFor.postgres)).compile();
    return [sql.replace(/^.*? where /, ""), parameters];
  };
  const subject = { not: { field: "subject", op: "eq", value: "x" } };
  assert.deepEqual(read("access", subject), ['"ticket"."subject" <> $1', ["x"]]);
  assert.deepEqual(read("filter", subject), ['("ticket"."subject" <> $1 or "ticket"."subject" is null)', ["x"]]);
  assert.deepEqual(read("access", { relation: "csat.survey.ticket", some: { field: "score", op: "gte", value: 4 } }), [
    'exists (select "sys_r1"."id" from "csat__survey" as "sys_r1" where "sys_r1"."workspace_id" = ' +
      '"ticket"."workspace_id" and "sys_r1"."ticket_id" = "ticket"."id" and (true and "sys_r1"."score" >= $1))',
    [4],
  ]);
});

test("RFC 21 rules 27 and 38: what it does not know throws a TypeError, and is never left out", () => {
  const amount = { amount: "100", currency: "EUR" };
  const { params } = paramsOf({ word: { type: "string", list: false } }, "access", { word: "x" });
  const wrong: Record<string, unknown> = {
    "an amount without its currency": compare("fld_fee", "lte", "decimal", "100"),
    "an amount in a param that has none": compare("fld_fee", "lte", "decimal", { param: "word" }),
    "a comparison that no amount has": compare("fld_fee", "eq", "decimal", amount),
    "the same with a param without a value": compare("fld_fee", "ne", "decimal", { param: "none" }),
    "an amount for a decimal": compare("fld_price", "lte", "decimal", amount),
    "isOther for a decimal": compare("fld_price", "isOther", "decimal", amount),
    "the currency of a decimal": { field: { currencyOf: app("fld_price") }, op: "eq", form: "text", value: "EUR" },
    "another operator": label("toString", "x"),
    "another part": { not: label("eq", "x") },
    "no value": label("eq"),
    "no list": label("in", "x"),
    "a list": label("eq", ["x"]),
    "null in a list": label("in", [null as unknown as Item]),
    "a number for a text": label("eq", 1),
    "a text for a number": compare("fld_count", "eq", "integer", "1"),
    "a part of another form": compare("fld_first", "eq", "id", "x"),
    "a field of another collection": compare("fld_subject", "eq", "text", "x"),
    "a field of a plugin with the same ID": { field: csat("fld_first"), op: "eq", form: "text", value: "x" },
    "another collection": { relation: { to: app("fld_ticket") }, collection: app("col_none"), some: { and: [] } },
    "neither some nor none": { ...ofTicket, every: { and: [] } },
  };
  for (const [what, part] of Object.entries(wrong)) {
    // Beside something that decides alone: it must be noticed all the same.
    for (const plain of [{ and: [{ or: [] }, part] }, { or: [{ and: [] }, part] }] as Plain[]) {
      assert.throws(() => textOf("postgres", plain, params), TypeError, what);
    }
  }
  const at = { tables, collection: app("col_task"), name: "sys_r1" };
  assert.throws(() => whereOf(at, { and: [] }, storedFor.postgres), TypeError);
});

test("RFC 21 rule 27: below a global table, the tie is to the nearest one with a workspace", () => {
  const global = (id: string) =>
    tables.map((table) =>
      table.collection.id === id
        ? { ...table, columns: table.columns.filter(({ name }) => name !== "workspace_id") }
        : table,
    );
  const plain: Plain = { ...ofTicket, some: { ...tasksOfTicket, some: { and: [] } } };
  const build = (id: string) => {
    const at = { tables: global(id), collection: app("col_task"), name: "t" };
    return builders.postgres
      .selectFrom("task as t")
      .select("t.id")
      .where(whereOf(at, plain, storedFor.postgres))
      .compile().sql;
  };
  assert.equal(
    build("col_ticket").replace(/^.*? where /, ""),
    'exists (select "sys_r1"."id" from "ticket" as "sys_r1" where "sys_r1"."id" = "t"."ticket_id" ' +
      'and exists (select "sys_r2"."id" from "task" as "sys_r2" where "sys_r2"."workspace_id" = "t"."workspace_id" ' +
      'and "sys_r2"."ticket_id" = "sys_r1"."id" and true))',
  );
  assert.throws(() => build("col_task"), TypeError); // Its tickets have a workspace, and nothing says which one counts.
});

test("RFC 21 rule 27: of two collections with the same ID, the one of the right owner is asked", () => {
  const [own] = tables.filter(({ collection: { id } }) => id === "col_ticket");
  assert.ok(own);
  // It stands first, so that whoever looks only at the ID finds it.
  const both = [{ ...own, name: "csat_ticket", collection: csat("col_ticket") }, ...tables];
  const nameFor = (collection: Ref) => {
    const plain: Plain = { relation: { to: app("fld_ticket") }, collection, some: { and: [] } };
    const where = whereOf({ tables: both, collection: app("col_task"), name: "t" }, plain, storedFor.postgres);
    return /from "(\w+)" as "sys_r1"/.exec(builders.postgres.selectFrom("task as t").where(where).compile().sql)?.[1];
  };
  assert.equal(nameFor(app("col_ticket")), "ticket");
  assert.equal(nameFor(csat("col_ticket")), "csat_ticket");
});

test("RFC 21 rule 36: only an amount has a currency, also when another field has two columns", () => {
  const span = { field: app("fld_span"), form: "datetime", type: "timestamptz(3)", required: false } as const;
  const wider = tables.map((table) => ({
    ...table,
    columns: [...table.columns, { ...span, name: "span_start" }, { ...span, name: "span_end" }],
  }));
  const at = { tables: wider, collection: app("col_task"), name: "t" };
  const ends: Plain = { field: { currencyOf: span.field }, op: "eq", form: "datetime", value: "2026-12-23T10:00:00Z" };
  assert.throws(() => whereOf(at, ends, storedFor.postgres), TypeError);
});
