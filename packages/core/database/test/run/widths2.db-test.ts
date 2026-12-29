// A trial, not for main: how wide the columns of texts are after many ways through the migrations.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Field, IndexPart } from "@unpublished/schema";
import { openPool } from "../../src/connect/connect.ts";
import { finishMigration, planMigration, readHistory } from "../../src/plan/plan.ts";
import { contract as contractNow, expand, expandWithin } from "../../src/run/run.ts";
import { foldTableName } from "../../src/tables/tables.ts";
import { app } from "../fixtures/helpdesk-model.ts";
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

test("widths", { timeout: 540_000 }, async (t) => {
  await part("old database, 60 to 100", async () => {
    const history = await historyOf(t, [[ticket([string(1, 60), string(2, 60, { required: true })], [[{ field: app("fld_s1") }]])], {}], [[ticket([string(1, 100), string(2, 60)], [[{ field: app("fld_s1") }]])], {}]);
    const database = await emptyDatabase(t, engine);
    await outcomeOf(expand({ database, history: { finished: history.finished.slice(0, 1) } }));
    await asBefore(database);
    same("old: 60 to 100, and one that may be empty now", [await outcomeOf(expand({ database, history })), await widths(database)], [namesOf(history).slice(1), { "fold s1": [512, true], "fold s2": [512, true], s1: [512, true], s2: [512, true] }]);
  });
  await part("old database, 31 and ten more", async () => {
    const all = numbers(1, 31).map((n) => string(n, 60));
    const history = await historyOf(t, [[ticket(all)], {}], [[ticket([...all, ...numbers(32, 41).map((n) => string(n, 60))])], {}]);
    const database = await emptyDatabase(t, engine);
    await outcomeOf(expand({ database, history: { finished: history.finished.slice(0, 1) } }));
    await asBefore(database);
    const before = [await tablesOnServer(database), await journalOn(database)];
    const outcome = await expand({ database, history });
    if (engine === "postgres") same("old: ten more fit on PostgreSQL", outcome.ok, true);
    else {
      same("old: ten more are refused", outcome.ok ? "ok" : outcome.problems.map(({ code }) => code), ["migration.too_large"]);
      same("old: nothing changed", [await tablesOnServer(database), await journalOn(database)], before);
      lines.push(`SAYS ${JSON.stringify(outcome.ok ? "" : outcome.problems).slice(0, 1100)}`);
      const fresh = await emptyDatabase(t, engine);
      same("way out: a new database", (await expand({ database: fresh, history })).ok, true);
      const other = await historyOf(t, [[ticket(all)], {}], [[ticket(all), realCollection(app("col_more"), "more", numbers(32, 41).map((n) => string(n, 60)))], {}]);
      same("way out: a second collection", (await expand({ database, history: other })).ok, true);
    }
  });
  await part("old database, an index over two", async () => {
    const both = [{ field: app("fld_s1") }, { field: app("fld_s2") }];
    const history = await historyOf(t, [[ticket([string(1, 60), string(2, 60)])], {}], [[ticket([string(1, 60), string(2, 60)], [both])], {}]);
    const database = await emptyDatabase(t, engine);
    await outcomeOf(expand({ database, history: { finished: history.finished.slice(0, 1) } }));
    await asBefore(database);
    same("old: an index over two", await outcomeOf(expand({ database, history })), engine === "postgres" ? namesOf(history).slice(1) : ["migration.too_large"]);
  });
  await part("required and not contracted", async () => {
    const history = await historyOf(t, [[ticket([string(1, 60)])], {}], [[ticket([string(1, 60, { required: true })])], {}], [[ticket([string(1, 200, { required: true })])], {}]);
    const database = await emptyDatabase(t, engine);
    await outcomeOf(expand({ database, history: { finished: history.finished.slice(0, 1) } }));
    same("required, then longer", await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
    same("it may still be empty", await widths(database), { "fold s1": [256, true], s1: [256, true] });
    const { add, change } = recordsOf(database);
    await add("ticket", acme, 1);
    await change("ticket", acme, 1, { s1: smile.repeat(200) });
    const outcome = await contract({ database, history });
    same("contracted", outcome.ok ? "ok" : outcome.problems, "ok");
    same("required and wide", (await widths(database)).s1, [256, false]);
    same("the text is whole", (await recordsOf(database).all("ticket"))[0]?.s1, smile.repeat(200));
  });
  for (const held of ["ticket", folds]) await part(`held ${held === folds ? "folds" : "ticket"}`, async () => {
    const history = await historyOf(t, [[ticket([string(1, 60)])], {}], [[ticket([string(1, 200)])], {}]);
    const database = await emptyDatabase(t, engine);
    await outcomeOf(expand({ database, history: { finished: history.finished.slice(0, 1) } }));
    await recordsOf(database).add("ticket", acme, 1, { s1: "one" });
    await askServer(database, `INSERT INTO ${folds} (workspace_id, id, s1) VALUES ('${acme}', '${idOf(1)}', 'one')`);
    const pool = await openPool({ ...database, max: 1 });
    let stopped: unknown;
    try {
      await pool.use(async ({ query }) => {
        await query("BEGIN", []);
        await query(`UPDATE ${held} SET s1 = 'held'`, []);
        stopped = await outcomeOf(expandWithin({ database, history }, { lockMs: 1000, quietMs: 5000, pausesMs: [200], silentMs: 1000 }));
        await query("COMMIT", []);
      });
    } finally { await pool.close(); }
    same(`held: it gives up`, stopped, ["migration.blocked"]);
    same(`held: how far it came`, only(await widths(database)), held === folds && engine === "postgres" ? { "fold s1": 64, s1: 256 } : { "fold s1": 64, s1: 64 });
    same(`held: the next run goes on`, await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
    same(`held: both are wide`, only(await widths(database)), { "fold s1": 256, s1: 256 });
    same(`held: what was written stands`, (await askServer(database, `SELECT s1 FROM ${held}`))[0]?.s1, "held");
  });
  await part("cut after the record's own table", async () => {
    const history = await historyOf(t, [[ticket([string(1, 60, { required: true })])], {}], [[ticket([string(1, 200, { required: true })])], {}]);
    const database = await emptyDatabase(t, engine);
    await outcomeOf(expand({ database, history: { finished: history.finished.slice(0, 1) } }));
    // The server has done it, and the run ended before it could write that down.
    await askServer(database, engine === "postgres" ? 'ALTER TABLE ticket ALTER COLUMN s1 TYPE varchar(256) COLLATE "C"' : "ALTER TABLE ticket MODIFY COLUMN s1 varchar(256) COLLATE utf8mb4_nopad_bin NOT NULL");
    same("cut: the next run goes on", await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
    same("cut: both are wide", await widths(database), { "fold s1": [256, true], s1: [256, false] });
  });
  await part("lowered, and more until the edge", async () => {
    const wide = (max: number) => numbers(1, 31).map((n) => string(n, max));
    const history = await historyOf(t, [[ticket(wide(500))], {}], [[ticket(wide(60))], {}], [[ticket([...wide(60), ...numbers(32, 35).map((n) => string(n, 60))])], {}]);
    const database = await emptyDatabase(t, engine);
    same("lowered: four more", await outcomeOf(expand({ database, history })), namesOf(history));
    const found = only(await widths(database));
    same("lowered: they stay wide in a new database", [found.s1, found["fold s1"], found.s32], [512, 512, 64]);
    const folder = await mkdtemp(join(tmpdir(), "edge-")); t.after(() => rm(folder, { recursive: true, force: true }));
    for (const fields of [wide(500), wide(60)]) { await planMigration(folder, realModel(ticket(fields)), {}); await finishMigration(folder, { slug: "step" }); }
    const answers = [];
    for (const more of [5, 6]) { const planned = await planMigration(folder, realModel(ticket([...wide(60), ...numbers(32, 31 + more).map((n) => string(n, 60))])), {}); answers.push(planned.ok ? "ok" : planned.problems.map(({ code }) => code)); if (!planned.ok) lines.push(`SAYS ${JSON.stringify(planned.problems).slice(0, 1000)}`); }
    same("lowered: the edge", answers, ["ok", ["migration.too_large"]]);
  });
  await part("a plugin goes, and comes back longer", async () => {
    const ref = (id: string) => ({ owner: "csat", id });
    const survey = (max: number) => realCollection(ref("col_survey"), "csat.survey", [{ ...string(1, max), ...ref("fld_s1") } as Field]);
    const packages = { csat: "csat" };
    const history = await historyOf(t, [[ticket([string(1, 60)]), survey(60)], packages], [[ticket([string(1, 60)])], {}], [[ticket([string(1, 60)]), survey(200)], packages]);
    const database = await emptyDatabase(t, engine);
    for (const n of [1, 2, 3]) same(`plugin: ${n}`, (await expand({ database, history: { finished: history.finished.slice(0, n) } })).ok, true);
    const rows = await askServer(database, `SELECT character_maximum_length AS n FROM information_schema.columns WHERE table_name IN ('csat__survey', '${foldTableName("csat__survey")}') AND column_name = 's1' AND table_schema = ${engine === "postgres" ? "'public'" : "DATABASE()"}`);
    same("plugin: both are wide", rows.map(({ n }) => Number(n)), [256, 256]);
  });

  const counts = { seed: 0, rounds: 0, migrations: 0, refused: 0, oldRefused: 0 };
  let seed = Date.now() % 100_000 + 200_000 + (engine === "postgres" ? 0 : 1);
  counts.seed = seed;
  const next = (below: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * below); };
  const maxes = [1, 60, 64, 65, 128, 129, 200, 256, 257, 512];
  const end = 42_000;
  while (performance.now() < end && lines.filter((one) => !one.startsWith("SAYS")).length < 6) await part(`round ${counts.rounds}`, async () => {
    counts.rounds += 1;
    const round = counts.rounds;
    const folder = await mkdtemp(join(tmpdir(), "random-")); t.after(() => rm(folder, { recursive: true, force: true }));
    let state = { fields: new Map(numbers(1, 3).map((n) => [n, { max: maxes[next(10)]!, required: false }])), index: [] as number[] };
    const models: (typeof state)[] = [];
    const widest: Map<number, number>[] = [];
    for (let i = 0; i < 6; i += 1) {
      const wanted = { fields: new Map([...state.fields].map(([n, one]) => [n, { ...one }])), index: [...state.index] };
      if (i > 0) for (let j = 0; j <= next(3); j += 1) {
        const n = 1 + next(wanted.fields.size); const one = wanted.fields.get(n)!;
        const what = next(6);
        if (what < 3) one.max = maxes[next(10)]!;
        else if (what === 3) one.required = !one.required;
        else if (what === 4) wanted.fields.set(wanted.fields.size + 1, { max: maxes[next(10)]!, required: false });
        else wanted.index = wanted.index.length > 0 && next(2) === 0 ? [] : [n, 1 + (n % wanted.fields.size)];
      }
      const fields = [...wanted.fields].map(([n, { max, required }]) => string(n, max, { required }));
      const planned = await planMigration(folder, realModel(ticket(fields, wanted.index.length > 0 ? [wanted.index.map((n) => ({ field: app(`fld_s${n}`) }))] : [])), {});
      if (!planned.ok) {
        counts.refused += 1;
        if (planned.problems.some(({ code }) => code !== "migration.too_large")) lines.push(`WRONG plan: ${JSON.stringify(planned.problems).slice(0, 400)}`);
        continue;
      }
      const finished = await finishMigration(folder, { slug: "step" });
      if (!finished.ok) continue; // Without a difference, there is nothing to finish.
      state = wanted; models.push(wanted);
      widest.push(new Map([...wanted.fields].map(([n, { max }]) => [n, Math.max(max, widest.at(-1)?.get(n) ?? 0)])));
    }
    const read = await readHistory(folder); assert.ok(read.ok, JSON.stringify(read));
    const { history } = read; const all = history.finished; counts.migrations += all.length;
    assert.equal(all.length, models.length);
    const [step, fresh, old] = [await emptyDatabase(t, engine), await emptyDatabase(t, engine), await emptyDatabase(t, engine)];
    const wantedAt = (at: number) => Object.fromEntries([...widest[at]!].flatMap(([n, max]) => [[`fold s${n}`, roomOf(max)], [`s${n}`, roomOf(max)]]).toSorted(([a], [b]) => (String(a) < String(b) ? -1 : 1)));
    let at = 0;
    const { add, change } = recordsOf(step);
    while (at < all.length) {
      at = Math.min(all.length, at + 1 + next(3));
      const upTo = { finished: all.slice(0, at) };
      same(`round ${round}: expand to ${at} of ${all.length}`, await outcomeOf(expand({ database: step, history: upTo })).then((one) => one.every((name) => namesOf(upTo).includes(name))), true);
      same(`round ${round}: widths after ${at} of ${all.length} ${JSON.stringify(models.map(({ fields }) => [...fields.values()].map(({ max }) => max)))}`, only(await widths(step)), wantedAt(at - 1));
      const full = Object.fromEntries([...models[at - 1]!.fields].map(([n, { max }]) => [`s${n}`, smile.repeat(max)]));
      if (at <= 3 && (await recordsOf(step).all("ticket")).length === 0) await add("ticket", acme, 1, full); else await change("ticket", acme, 1, full);
      const [row = {}] = await recordsOf(step).all("ticket");
      same(`round ${round}: whole after ${at}`, Object.keys(full).filter((name) => row[name] !== full[name]), []);
      if (next(2) === 0) { const outcome = await contract({ database: step, history: upTo }); same(`round ${round}: contract ${at}`, outcome.ok ? "ok" : outcome.problems, "ok"); }
    }
    const outcome = await contract({ database: step, history }); same(`round ${round}: contract at the end`, outcome.ok ? "ok" : outcome.problems, "ok");
    same(`round ${round}: new`, (await expand({ database: fresh, history })).ok, true);
    const [one, two] = [withSameKeys(await tablesOnServer(step)), withSameKeys(await tablesOnServer(fresh))];
    same(`round ${round}: the same tables as a new one`, [one.ticket, one[folds]], [two.ticket, two[folds]]);
    await expand({ database: old, history: { finished: all.slice(0, 1) } }); await asBefore(old);
    if (all.length > 1) {
      const last = await expand({ database: old, history });
      if (!last.ok) { counts.oldRefused += 1; same(`round ${round}: old, why it is refused`, [engine, ...last.problems.map(({ code }) => code)], ["mariadb", "migration.too_large"]); }
      const first = models[0]!.fields; const found = only(await widths(old));
      same(`round ${round}: old, none is narrower`, [...first.keys()].flatMap((n) => [found[`s${n}`], found[`fold s${n}`]]).every((n) => n === 512), true);
      if (last.ok) { const ended = await contract({ database: old, history }); const after = only(await widths(old)); same(`round ${round}: old, contracted`, [ended.ok, [...first.keys()].every((n) => after[`s${n}`] === 512)], [true, true]); }
    }
  });

  if (process.env["QA_FAULTS"] !== undefined) await part("planted faults", async () => {
    const own = join(import.meta.dirname, "../..");
    const env: NodeJS.ProcessEnv = { ...process.env }; delete env["NODE_TEST_CONTEXT"];
    const faults = [
      ["none", "src/plan/names.ts", "", "", "test/run/two-releases.db-test.ts"],
      ["none", "src/plan/names.ts", "", "", "test/plan/sizes.test.ts"],
      ["the whole history", "src/plan/names.ts", "findLast(({ at }) => at < count)", "findLast(({ at }) => at < count || at >= 0)", "test/run/two-releases.db-test.ts"],
      ["today's max", "src/plan/sizes.ts", "withRoom({ ...after, fields: today }, names).fields", "today", "test/plan/sizes.test.ts"],
      ["not the folded form", "src/run/steps.ts", "return was !== undefined && (roomIn", "return table.folds === undefined && was !== undefined && (roomIn", "test/run/two-releases.db-test.ts"],
    ] as const;
    for (const [name, file, from, to, tests] of faults) {
      const copy = mkdtempSync(join(own, "../database-fault-"));
      try {
        cpSync(own, copy, { recursive: true, verbatimSymlinks: true });
        const text = readFileSync(join(copy, file), "utf8"); const changed = from === "" ? text : text.replaceAll(from, to);
        const { status, stdout } = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "--test-name-pattern=S-012.1", join(copy, tests)], { env, encoding: "utf8", timeout: 90_000 });
        if (from === "") { same(`fault none: ${tests}`, [status, /# pass [1-9]/.test(stdout)], [0, true]); if (status !== 0) lines.push(`fault none said ${stdout.slice(0, 500).replaceAll("\n", " / ")}`); continue; }
        same(`fault "${name}" is planted`, changed !== text, true);
        writeFileSync(join(copy, file), changed);
        const second = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "--test-name-pattern=S-012.1", join(copy, tests)], { env, encoding: "utf8", timeout: 90_000 });
        same(`fault "${name}" is noticed`, [status, second.status], [0, 1]);
        lines.push(`SAYS fault ${name}: ${(/error: [^#]*/.exec(second.stdout)?.[0] ?? "").slice(0, 220).replaceAll("\n", " / ")}`);
      } finally { rmSync(copy, { recursive: true, force: true }); }
    }
  });
  assert.fail(`\nTRIAL ${engine}: ${good} right, ${lines.filter((one) => !one.startsWith("SAYS")).length} not, ${JSON.stringify(counts)}${lines.map((line) => `\nTRIAL ${engine}: ${line}`).slice(0, 40).join("")}`);
});
