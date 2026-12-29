// A trial, not for main: how wide the columns of texts are after many ways through the migrations.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field, IndexPart } from "@unpublished/schema";
import { openPool } from "../../src/connect/connect.ts";
import { finishMigration, planMigration, readHistory } from "../../src/plan/plan.ts";
import { contract as contractNow, expand, expandWithin } from "../../src/run/run.ts";
import { foldTableName } from "../../src/tables/tables.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection, realModel } from "../fixtures/real-model.ts";
import { age, day } from "../support/contracting.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf, journalOn, namesOf, outcomeOf, withSameKeys } from "../support/history.ts";
import { recordsOf } from "../support/records.ts";
import { acme, idOf } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

const [engine = "postgres"] = engines;
const lines: string[] = [];
let good = 0;
const same = (what: string, found: unknown, wanted: unknown) => {
  try { assert.deepEqual(found, wanted); good += 1; } catch { lines.push(`WRONG ${what}: ${JSON.stringify(found)?.slice(0, 420)} and not ${JSON.stringify(wanted)?.slice(0, 260)}`); }
};
const part = async (name: string, work: () => Promise<void>) => {
  try { await work(); } catch (error) { lines.push(`BROKE ${name}: ${String((error as Error)?.stack ?? error).slice(0, 700).replaceAll("\n", " / ")}`); }
};
const string = (n: number, max: number, more: object = {}): Field => ({ ...{ ...app(`fld_s${n}`), name: `s${n}`, type: "string", max, required: false, unique: false }, ...more }) as Field;
const ticket = (fields: Field[], indexes: IndexPart[][] = []) => realCollection(app("col_ticket"), "ticket", fields, { indexes });
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
const folds = foldTableName("ticket");
type Database = Awaited<ReturnType<typeof emptyDatabase>>;
const widths = async (database: Database) => {
  const rows = await askServer(database, `SELECT table_name AS t, column_name AS c, character_maximum_length AS n, is_nullable AS e FROM information_schema.columns WHERE table_name IN ('ticket', '${folds}') AND column_name LIKE 's%' AND table_schema = ${engine === "postgres" ? "'public'" : "DATABASE()"}`);
  return Object.fromEntries(rows.map(({ t, c, n, e }) => [`${t === "ticket" ? "" : "fold "}${c}`, [Number(n), e === "YES"]] as const).toSorted(([a], [b]) => (a < b ? -1 : 1)));
};
const only = (found: Awaited<ReturnType<typeof widths>>) => Object.fromEntries(Object.entries(found).map(([name, [n]]) => [name, n]));
/** As a version before made it: each text has 512. */
const asBefore = async (database: Database) => {
  for (const [name, [n, empty]] of Object.entries(await widths(database))) {
    const [table, column] = name.startsWith("fold ") ? [folds, name.slice(5)] : ["ticket", name];
    if (n === 512) continue;
    await askServer(database, engine === "postgres" ? `ALTER TABLE ${table} ALTER COLUMN ${column} TYPE varchar(512) COLLATE "C"` : `ALTER TABLE ${table} MODIFY COLUMN ${column} varchar(512) COLLATE utf8mb4_nopad_bin ${empty ? "" : "NOT NULL"}`);
  }
};
/** A day later. */
const contract = async (options: Parameters<typeof contractNow>[0] & { database: Database }) => {
  for (const name of namesOf(options.history)) await age(options.database, day + 60, name);
  return contractNow(options);
};
const smile = "\u{1F600}";
const roomOf = (max: number) => [64, 128, 256, 512].find((room) => room >= max);

test("places", { timeout: 55_000 }, async (t) => {
  const at = async (history: Awaited<ReturnType<typeof historyOf>>, count: number, database: Database) => outcomeOf(expand({ database, history: { finished: history.finished.slice(0, count) } }));
  const full = (n: number) => smile.repeat(n);
  await part("unique, with a default, required", async () => {
    const fields = (max: number) => [string(1, max, { unique: true }), string(2, max, { default: "usual", required: true }), string(3, max, { unique: true, required: true, default: "one" })];
    const history = await historyOf(t, [[ticket(fields(60))], {}], [[ticket(fields(200))], {}], [[ticket(fields(512))], {}]);
    const [database, fresh] = [await emptyDatabase(t, engine), await emptyDatabase(t, engine)];
    const { add, change, all } = recordsOf(database);
    await at(history, 1, database); await add("ticket", acme, 1, { s1: "a", s2: "b", s3: "c" });
    for (const [count, max] of [[2, 200], [3, 512]] as const) {
      await at(history, count, database);
      same(`unique: widths ${max}`, only(await widths(database)), Object.fromEntries(["fold s1", "fold s2", "fold s3", "s1", "s2", "s3"].map((name) => [name, max === 200 ? 256 : 512])));
      await change("ticket", acme, 1, { s1: full(max), s2: full(max), s3: full(max) });
      const [row = {}] = await all("ticket"); same(`unique: whole ${max}`, [row.s1, row.s2, row.s3].map((one) => one === full(max)), [true, true, true]);
      // The same long text once more, which differs from nothing: it must be refused as before.
      same(`unique: twice ${max}`, await add("ticket", acme, 10 + count, { s1: full(max), s2: "x", s3: `other ${count}` }).then(() => "saved", () => "refused"), "refused");
      // Only the last character differs: both have to fit.
      same(`unique: another end ${max}`, await add("ticket", acme, 20 + count, { s1: `${full(max - 1)}x`, s2: "x", s3: `end ${count}` }).then(() => "saved", (error: unknown) => String(error)), "saved");
    }
    const ended = await contract({ database, history }); same("unique: contracted", ended.ok, true);
    await expand({ database: fresh, history });
    const [one, two] = [withSameKeys(await tablesOnServer(database)), withSameKeys(await tablesOnServer(fresh))];
    same("unique: the same tables as a new one", [one.ticket, one[folds]], [two.ticket, two[folds]]);
  });
  await part("a text of a plugin in a collection of the app", async () => {
    const of = (max: number) => ({ ...string(1, max), ...csat("fld_cs_mood"), name: "csat.mood" }) as Field;
    const own = string(1, 60);
    const packages = { csat: "csat" };
    const history = await historyOf(t, [[ticket([own, of(60)])], packages], [[ticket([own, of(200)])], packages], [[ticket([own])], {}], [[ticket([string(1, 100)])], {}], [[ticket([string(1, 100), of(500)])], packages]);
    const [database, fresh] = [await emptyDatabase(t, engine), await emptyDatabase(t, engine)];
    const moods = async (where: Database) => (await askServer(where, `SELECT table_name AS t, column_name AS c, character_maximum_length AS n FROM information_schema.columns WHERE table_name IN ('ticket', '${folds}') AND column_name LIKE '%mood%' AND table_schema = ${engine === "postgres" ? "'public'" : "DATABASE()"}`)).map(({ t: table, c, n }) => [table === "ticket" ? "own" : "fold", String(c), Number(n)] as const).toSorted(([a], [b]) => (a < b ? 1 : -1));
    const { add, change, all } = recordsOf(database);
    await at(history, 1, database);
    const column = (await moods(database))[0]?.[1] ?? "";
    await add("ticket", acme, 1, { s1: "a", [column]: "kept" });
    for (const [count, room] of [[1, 64], [2, 256], [3, 256], [4, 256], [5, 512]] as const) {
      await at(history, count, database);
      same(`plugin's text after ${count}`, (await moods(database)).map(([which, , n]) => [which, n]), [["own", room], ["fold", room]]);
      same(`plugin's text after ${count}: it stands`, (await all("ticket"))[0]?.[column], "kept");
    }
    await change("ticket", acme, 1, { [column]: full(500) }); same("plugin's text: whole", (await all("ticket"))[0]?.[column] === full(500), true);
    await expand({ database: fresh, history }); same("plugin's text: a new database", await moods(fresh), await moods(database));
    const ended = await contract({ database, history }); same("plugin's text: contracted", [ended.ok, await moods(database)], [true, await moods(fresh)]);
    const old = await emptyDatabase(t, engine); await at(history, 1, old); await asBefore(old);
    for (const table of ["ticket", folds]) await askServer(old, engine === "postgres" ? `ALTER TABLE ${table} ALTER COLUMN ${column} TYPE varchar(512) COLLATE "C"` : `ALTER TABLE ${table} MODIFY COLUMN ${column} varchar(512) COLLATE utf8mb4_nopad_bin`);
    await at(history, 5, old); same("plugin's text: from before, never narrower", (await moods(old)).map(([, , n]) => n), [512, 512]);
  });
  await part("companies that are behind", async () => {
    const history = await historyOf(t, ...[60, 100, 200, 300].map((max) => [[ticket([string(1, max)])], {}] as const));
    for (const behind of [1, 2, 3, 4]) {
      const database = await emptyDatabase(t, engine); await at(history, behind, database);
      same(`behind ${behind}: before`, only(await widths(database)).s1, [64, 128, 256, 512][behind - 1]);
      await recordsOf(database).add("ticket", acme, 1, { s1: "a" }); await at(history, 4, database);
      await recordsOf(database).change("ticket", acme, 1, { s1: full(300) });
      same(`behind ${behind}: after`, [only(await widths(database)), (await recordsOf(database).all("ticket"))[0]?.s1 === full(300)], [{ "fold s1": 512, s1: 512 }, true]);
    }
  });
  assert.fail(`\nTRIAL ${engine}: PLACES ${good} right, ${lines.length} not${lines.map((line) => `\nTRIAL ${engine}: ${line}`).slice(0, 30).join("")}`);
});
