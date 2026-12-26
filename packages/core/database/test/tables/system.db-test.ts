import assert from "node:assert/strict";
import { test } from "node:test";
import type { Engine } from "../../src/connect/connect.ts";
import { quoted } from "../../src/tables/tables.ts";
import { engines } from "../support/empty-database.ts";
import { acme, birch, idOf, makeDesk } from "../support/tables.ts";

/** So many characters, each with the 4 bytes that one has at most. An index has to have room for them too. */
const long = (characters: number) => "🎫".repeat(characters);
const whole = Number.MAX_SAFE_INTEGER;
const at = "2026-12-23 10:00:00.123";
const json = { "é 'it' \\ \" 🎫": [null, true, 0.1, "\u001f\n", { deep: [[]] }], "": "" };
const [one, two, three] = [idOf(1), idOf(2), idOf(3)];

/** The tables that saving needs (RFC 23 to 25), each with one row whose texts are as long as they may be. */
const rows: Record<string, Record<string, unknown>> = {
  sys_record: { id: one, collection: long(190), state: long(16), turn: whole, leads_to: two, marks: json },
  sys_taken: {
    record: one,
    entry: long(190),
    thing: two,
    counts_with: long(190),
    value: long(512),
    amount: whole,
    starts_at: at,
    ends_at: at,
  },
  sys_counter: { field: long(300), last: whole },
  sys_commit: { id: one, at, action: long(190), cause: long(16), member: two, parts: json, events: json, form: whole },
  sys_change: {
    ...{ record: one, version: whole, at, commit: two, part: whole },
    ...{ collection: long(190), kind: long(16), fields: json },
  },
  sys_change_values: { record: one, version: whole, at, values: json },
  sys_change_large: { record: one, field: long(190), digest: long(71), month: "2026-12-01", value: json },
  sys_made: { record: one, collection: long(190), at, caller: long(190), hash: long(71), form: whole },
  sys_request_key: {
    ...{ caller: long(190), action: long(190), key: long(190), input_hash: long(71) },
    ...{ answer: json, form: whole, saved_at: at },
  },
  sys_trash: {
    ...{ record: one, collection: long(190), deletion: two, along_with: three, at },
    ...{ version: whole, values: json, columns: json, form: whole },
  },
  sys_trash_link: { deletion: one, target: two, record: three, field: long(190), version: whole },
};
/** No other column of theirs may be empty. */
const mayBeEmpty: Record<string, readonly string[]> = {
  sys_record: ["leads_to", "marks"],
  sys_taken: ["value", "starts_at", "ends_at"],
  sys_commit: ["member"],
  sys_request_key: ["answer"],
  sys_trash: ["along_with", "columns"],
};

/** As a driver takes it: a list would become one of PostgreSQL. */
const sent = (row: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(row).map(([name, value]) => [name, value === json ? JSON.stringify(json) : value]));
/** The two drivers give a number, a time and JSON in different forms. */
function received(value: unknown, expected: unknown): unknown {
  if (typeof expected === "number") {
    return Number(value);
  }
  if (expected === at) {
    return String(value).replace(/\+00$/, "");
  }
  return expected === json && typeof value === "string" ? JSON.parse(value) : value;
}

async function prepare(t: Parameters<typeof makeDesk>[0], engine: Engine) {
  const desk = await makeDesk(t, engine);
  await desk.create();
  const add = (table: string, workspace: string, row: Record<string, unknown>) =>
    desk.write(table, { workspace_id: workspace, ...sent(row) });
  const only = async (table: string, workspace: string, expected: Record<string, unknown>) => {
    const found = await desk.ask(`SELECT * FROM ${table} WHERE workspace_id = '${workspace}'`);
    const read = found.map((row) =>
      Object.fromEntries(Object.entries(row).map(([name, value]) => [name, received(value, expected[name])])),
    );
    assert.deepEqual(read, [{ workspace_id: workspace, ...expected }], table);
  };
  return { ...desk, add, only };
}

for (const engine of engines) {
  test(`${engine}: RFC 24 rule 42: each table for saving keeps the longest values as they are`, async (t) => {
    const { add, only } = await prepare(t, engine);
    for (const [table, row] of Object.entries(rows)) {
      await add(table, acme, row);
      await only(table, acme, row);
    }
  });

  test(`${engine}: RFC 24 rule 42: only nine of their columns may be empty`, async (t) => {
    const { add, only } = await prepare(t, engine);
    for (const [table, row] of Object.entries(rows)) {
      const empty = mayBeEmpty[table] ?? [];
      for (const column of Object.keys(row).filter((name) => !empty.includes(name))) {
        await assert.rejects(add(table, birch, { ...row, [column]: null }), { code: "database.failed" }, column);
      }
      const least = { ...row, ...Object.fromEntries(empty.map((name) => [name, null])) };
      await add(table, birch, least);
      await only(table, birch, least);
    }
  });

  test(`${engine}: RFC 23: keys that differ by a capital, an accent or a space at the end are not the same`, async (t) => {
    const { add, ask } = await prepare(t, engine);
    const alike = ["Key", "key", "key ", "kéy"];
    for (const column of ["key", "caller", "action"]) {
      for (const text of alike) {
        await add("sys_request_key", acme, { ...rows.sys_request_key, [column]: text });
      }
      for (const text of alike) {
        const name = quoted(engine, column);
        const found = await ask(`SELECT ${name} AS found FROM sys_request_key WHERE ${name} = '${text}'`);
        assert.deepEqual(found, [{ found: text }]);
      }
    }
  });

  test(`${engine}: RFC 39: a token belongs to a member of its workspace, and a secret to a token of it`, async (t) => {
    const { add, only } = await prepare(t, engine);
    const token = {
      ...{ id: two, version: 1, member_id: one, name: long(80), scope: "everything", days: 90 },
      ...{ made_at: at, ends_at: at, stopped_at: null, stopped_by: null },
    };
    // As long as the texts of both are: "sha256:" and 64 characters, and the first 12 of the secret.
    const hash = `sha256:${"0f".repeat(32)}`;
    const secret = { id: three, token_id: two, hash, first: "fwt_ABEiM0RV", made_at: at, ends_at: null, used_at: null };
    // The same row goes through in the right workspace, so nothing else in it is refused.
    const refused = { name: "DatabaseError" };

    const member = { id: one, version: 1, edit_version: 1, created_at: at, updated_at: at };
    await add("sys_member", acme, { ...member, kind: "person", state: "active" });
    await assert.rejects(add("sys_token", birch, token), refused);
    await add("sys_token", acme, token);
    await assert.rejects(add("sys_token_secret", birch, secret), refused);
    await add("sys_token_secret", acme, secret);
    await only("sys_token", acme, token);
    await only("sys_token_secret", acme, secret);
  });
}
