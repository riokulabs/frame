import assert from "node:assert/strict";
import { test } from "node:test";
import { type Collection, columnNames, type Field, tableName } from "@unpublished/schema";
import { systemColumns } from "../../src/names/names.ts";
import { model } from "../fixtures/helpdesk-model.ts";

const base = { owner: "app", id: "fld_x", name: "x", required: false, unique: false } as const;
const text = (name: string): Field => ({ ...base, name, type: "string", max: 10 });

test("RFC 13 rules 58 to 60: the columns of each field and the name of each table of the helpdesk", () => {
  const names = model.collections.map((item) => [tableName(item), item.fields.flatMap(columnNames).join(" ")]);
  assert.deepEqual(names, [
    ["attachment", "message_id file_name"],
    ["csat__survey", "ticket_id score comment answered_at"],
    ["customer", "name plan_id"],
    ["message", "ticket_id body internal"],
    ["note", "message_id text"],
    ["plan", "name status"],
    ["post", "thread_id"],
    ["scan", "attachment_id"],
    ["team", "name"],
    ["thread", "first_post_id"],
    ["ticket", "number subject priority requester_id team_id assignee_id resolution status"],
  ]);
});

test("RFC 13 rules 58 to 60: types with several columns, capital letters in a row and a hyphen in the key", () => {
  const several = (["money", "period", "zonedDatetime"] as const).map((type) =>
    columnNames({ ...base, name: "dueBy", type }),
  );
  assert.deepEqual(several, [
    ["due_by_amount", "due_by_currency"],
    ["due_by_start", "due_by_end"],
    ["due_by_local", "due_by_zone", "due_by_utc"],
  ]);
  assert.deepEqual(columnNames(text("customerURL")), ["customer_u_r_l"]);
  const [first] = model.collections;
  assert.equal(tableName({ ...first, name: "live-chat.chat_room" } as Collection), "live-chat__chat_room");
});

test("RFC 13 rule 87: files and a relation to several records have no column, and a relation to one has its own", () => {
  assert.deepEqual(columnNames({ ...base, type: "file" }), []);
  assert.deepEqual(columnNames({ ...base, type: "file", many: false }), []);
  assert.deepEqual(columnNames({ ...base, type: "relation", many: true }), []);
  assert.deepEqual(columnNames({ ...base, type: "relation", many: false }), ["x_id"]);
});

test("RFC 13 rule 61: the columns of the framework", () => {
  assert.equal(
    systemColumns.join(" "),
    "workspace_id id version edit_version created_at created_by updated_at updated_by",
  );
});

test("RFC 13 rule 59: two different names never give one column", () => {
  let names = ["a", "b"];
  const all = [...names];
  for (let length = 2; length <= 5; length++) {
    names = names.flatMap((name) => ["a", "b", "A", "B", "1"].map((next) => name + next));
    all.push(...names);
  }
  assert.equal(new Set(all.flatMap((name) => columnNames(text(name)))).size, 2 * (1 + 5 + 25 + 125 + 625));
});
