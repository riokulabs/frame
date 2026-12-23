import assert from "node:assert/strict";
import { test } from "node:test";
import { type KeyUse, keyOf, tablesOf } from "@unpublished/database";
import { app, csat, model } from "../fixtures/helpdesk-model.ts";

const built = tablesOf("mariadb", model);
assert.ok(built.ok);
const { tables } = built;
const find = keyOf(tables);
/** The name that the table has for its key of this kind on this column. */
const nameOf = (table: string, kind: string, column: string) =>
  tables.find(({ name }) => name === table)?.keys.find((key) => key.kind === kind && key.columns[1] === column)?.name ??
  assert.fail(`${table} ${kind} ${column}`);

const ticket = app("col_ticket");
const member = { owner: "core", id: "col_member" };

test("RFC 17 rules 22 and 23: a constraint leads to its collection and its fields", () => {
  const cases: [constraint: string, table: string, use: KeyUse][] = [
    [nameOf("ticket", "uq", "number"), "ticket", { collection: ticket, fields: [app("fld_number")] }],
    [nameOf("ticket", "fk", "team_id"), "ticket", { collection: ticket, fields: [app("fld_team")] }],
    [
      nameOf("csat__survey", "fk", "ticket_id"),
      "csat__survey",
      { collection: csat("col_survey"), fields: [csat("fld_ticket")] },
    ],
    // No field of a collection stands behind it.
    ["sys_uq_sys_member_d5ec8e19d4", "sys_member", { collection: member, fields: [] }],
    ["sys_pk_sys_member_c4af15e185", "sys_member", { collection: member, fields: [] }],
    ["PRIMARY", "sys_member", { collection: member, fields: [] }],
    ["PRIMARY", "ticket", { collection: ticket, fields: [] }],
  ];
  for (const [constraint, table, use] of cases) {
    assert.deepEqual(find(constraint, table), use, `${constraint} of ${table}`);
  }
});

test("RFC 17 rules 22 and 23: what nobody knows, or belongs to another table, gives nothing", () => {
  const unique = nameOf("ticket", "uq", "number");
  const cases: [constraint: string, table: string][] = [
    [unique, "team"],
    [unique, "TICKET"],
    [unique.toUpperCase(), "ticket"],
    [nameOf("ticket", "ix", "team_id"), "ticket"],
    ["PRIMARY", "other"],
    ["primary", "ticket"],
    ["", ""],
    ["constructor", "ticket"],
    ["PRIMARY", "__proto__"],
  ];
  for (const [constraint, table] of cases) {
    assert.equal(find(constraint, table), undefined, `${constraint} of ${table}`);
  }
});
