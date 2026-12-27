import assert from "node:assert/strict";
import { test } from "node:test";
import type { Engine } from "../../src/connect/connect.ts";
import { engines } from "../support/empty-database.ts";
import { acme, birch, idOf, makeDesk } from "../support/tables.ts";

/** So many characters, each with the 4 bytes that one has at most. An index has to have room for them too. */
const long = (characters: number) => "🎫".repeat(characters);
const whole = Number.MAX_SAFE_INTEGER;
const at = "2026-12-23 10:00:00.123";
const json = { "é 'it' \\ \" 🎫": [null, true, 0.1, "\u001f\n", { deep: [[]] }], "": "" };
const [one, two, three] = [idOf(1), idOf(2), idOf(3)];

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
