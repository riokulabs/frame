// An app with one company whose list, keys for tokens and accounts are to move to a control database.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { type Database, type DatabaseOptions, type Engine, openDatabase } from "../../src/connect/connect.ts";
import type { History } from "../../src/plan/plan.ts";
import { usualWaits } from "../../src/run/carry-out.ts";
import { movedTables } from "../../src/run/control.ts";
import { announce, expandWithin, listFits } from "../../src/run/run.ts";
import { quoted } from "../../src/tables/tables.ts";
import { emptyDatabase } from "./empty-database.ts";
import { historyOf, namesOf, outcomeOf } from "./history.ts";
import { onlyIndex } from "./stopped-runs.ts";
import { acme, idOf } from "./tables.ts";
import { askServer } from "./tables-on-server.ts";

export const waits = { ...usualWaits, silentMs: 100, pausesMs: Array.from({ length: 20 }, () => 100) };
export const [at, later] = ["'2026-12-01 10:00:00.123'", "'2036-12-01 10:00:00.456'"];
export const hash = (letter: string) => `sha256:${letter.repeat(64)}`;
/** More than two pages. */
export const signIns = Array.from(
  { length: 1100 },
  (_, index) => hash("a").slice(0, -4) + String(index).padStart(4, "0"),
);

/** As an app with one company leaves its database: a list, two keys of which one has ended, and accounts. */
export const accountsOf = (engine: Engine) => [
  `INSERT INTO sys_directory (id, name, state, epoch, created_at) VALUES ('${acme}', 'default', 'active', 1, ${at})`,
  `INSERT INTO sys_workspace (workspace_id, state, epoch) VALUES ('${acme}', 'active', 1)`,
  `INSERT INTO sys_token_key (id, ${quoted(engine, "key")}, made_at, ends_at)
    VALUES ('${idOf(90)}', '${"k".repeat(43)}', '2026-01-01 00:00:00.001', '2026-02-01 00:00:00.002')`,
  `INSERT INTO sys_user (id, realm, address, made_at)
    VALUES ('${idOf(1)}', 'app', 'ana@example.com', ${at}), ('${idOf(2)}', 'app', 'kim@example.com', ${at})`,
  `INSERT INTO sys_user_password (user_id, hash) VALUES ('${idOf(1)}', 'old password')`,
  `INSERT INTO sys_sign_in (hash, user_id, made_at, ends_at)
    VALUES ${signIns.map((one) => `('${one}', '${idOf(1)}', ${at}, ${later})`).join(", ")}`,
  `INSERT INTO sys_link (realm, kind, address, hash, ends_at) VALUES ${["sign-up", "new-password"]
    .map((kind, index) => `('app', '${kind}', 'lee@example.com', '${hash(String(index))}', ${later})`)
    .join(", ")}`,
  `INSERT INTO sys_try (id, about, ends_at) VALUES ('${idOf(5)}', 'somebody', ${later})`,
];

/** Every row of every table that moves. */
export async function rowsOf(options: DatabaseOptions): Promise<Record<string, unknown>> {
  const all: Record<string, unknown> = {};
  for (const { name, keys } of movedTables(options.engine)) {
    const primary = keys.find(({ kind }) => kind === "pk")?.columns.join(", ");
    all[name] = await askServer(options, `SELECT * FROM ${name} ORDER BY ${primary}`);
  }
  return all;
}
export const nothing = (engine: Engine) => Object.fromEntries(movedTables(engine).map(({ name }) => [name, []]));
export const homeOf = async (options: DatabaseOptions) =>
  (await askServer(options, "SELECT directory, shared, move FROM sys_directory_home"))[0];

export async function appWithOne(t: TestContext, engine: Engine, left = accountsOf(engine)) {
  const closing: Database[] = [];
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => Promise.all(closing.map((database) => database.close(AbortSignal.timeout(2000)))));
  const [records, control] = [await emptyDatabase(t, engine), await emptyDatabase(t, engine)];
  const [first] = onlyIndex;
  assert.ok(first);
  const history = await historyOf(t, first);
  const one = (database = records) => outcomeOf(expandWithin({ database, history }, waits));
  const many = (database = records, controlName = control.name) =>
    outcomeOf(expandWithin({ database, controlName, history }, waits));
  const open = async (from = records) => {
    const database = await openDatabase({ ...from, max: 1 });
    closing.push(database);
    return database;
  };
  assert.deepEqual(await one(), namesOf(history));
  await askServer(records, ...left);
  return { records, control, history, one, many, open };
}
export const codeOf = async (database: Database, control?: DatabaseOptions) =>
  (await listFits(database, control))?.code;

/** What a process of the app does first when it starts. */
export const announceLater = async (database: Database, history: History) => {
  for (;;) {
    try {
      return await announce(database, history, idOf(8), { release: "1", role: "web", name: "web-2" });
    } catch {
      await pause(50); // It waits 3 seconds at most, and then tries again.
    }
  }
};
