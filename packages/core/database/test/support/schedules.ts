// Gives a test the tables of work at fixed times on the server that test:db started, and stores with connections of their own.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { type Database, type Engine, openDatabase, openPool, type Pool } from "../../src/connect/connect.ts";
import { announce } from "../../src/run/fits.ts";
import { beginForm, endForm } from "../../src/run/form.ts";
import { journalTables } from "../../src/run/journal.ts";
import { type Plan, type ScheduleTimes, scheduleStoreOf } from "../../src/schedules/schedules.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { modelOf } from "../fixtures/helpdesk-model.ts";
import { emptyDatabase } from "./empty-database.ts";

const [minute, hour, day] = [60_000, 3_600_000, 86_400_000];

/** `30 minutes`, `twice a day from 08:00`, or `day at 08:00`, and `day at 08:00 +2` in a zone two hours ahead. The real ones are tested where they are read. */
function wordsOf(says: string) {
  const [, minutes] = /^(\d+) minutes$/.exec(says) ?? [];
  if (minutes !== undefined) {
    return { step: Number(minutes) * minute, offset: 0, ahead: 0, isOfDay: false };
  }
  const [, begin] = /^twice a day from (\d\d):00$/.exec(says) ?? [];
  if (begin !== undefined) {
    return { step: day / 2, offset: Number(begin) * hour, ahead: 0, isOfDay: true };
  }
  const [, hours, rest, ahead = "0"] = /^day at (\d\d):(\d\d)(?: ([+-]\d+))?$/.exec(says) ?? assert.fail(says);
  const offset = Number(hours) * hour + Number(rest) * minute - Number(ahead) * hour;
  return { step: day, offset, ahead: Number(ahead) * hour, isOfDay: true };
}
export const times: ScheduleTimes = {
  after(says, moment, count) {
    const { step, offset } = wordsOf(says);
    const first = (Math.floor((moment - offset) / step) + 1) * step + offset;
    return Array.from({ length: count }, (_, index) => first + index * step);
  },
  firstAfter(says, moment, latest) {
    const { ahead, isOfDay } = wordsOf(says);
    const dateOf = (one: number) => Math.floor((one + ahead) / day);
    const found = times.after(says, moment, 3);
    return found.find((one) => !isOfDay || latest === undefined || dateOf(one) > dateOf(latest)) ?? assert.fail();
  },
};

export const planOf = (id: string, schedules: Readonly<Record<string, string>>): Plan => ({
  id,
  schedules: Object.entries(schedules).map(([name, says]) => ({ name, says })),
});

export async function prepareSchedules(t: TestContext, engine: Engine, companies: readonly string[]) {
  const opened: (Database | Pool)[] = [];
  t.after(() => Promise.all(opened.map((one) => one.close(AbortSignal.timeout(2000)))));
  const options = await emptyDatabase(t, engine);
  const pool = await openPool({ ...options, max: 2 });
  opened.push(pool);
  const ask = (text: string) => pool.use(async ({ query }) => (await query(text, [])).rows.map((row) => ({ ...row })));
  const built = tablesOf(engine, modelOf());
  assert.ok(built.ok);
  for (const statement of createStatements(engine, [...built.tables, ...journalTables(engine)])) {
    await ask(statement);
  }
  await pool.use(async ({ query }) => {
    await beginForm(query, engine);
    await endForm(query);
  });
  const addCompanies = (ids: readonly string[], state = "active") =>
    ask(
      `INSERT INTO sys_workspace (workspace_id, state, epoch) VALUES ${ids.map((id) => `('${id}', '${state}', 1)`).join(", ")}`,
    );
  if (companies.length > 0) {
    await addCompanies(companies);
  }
  const open = async (now?: () => Date, max = 2) => {
    const database = await openDatabase({ ...options, max });
    opened.push(database);
    return { database, ...scheduleStoreOf(database, now) };
  };
  const q = (name: string) => (engine === "postgres" ? `"${name}"` : `\`${name}\``);
  const shown = (name: string) =>
    engine === "postgres"
      ? `to_char(${q(name)} AT TIME ZONE 'UTC', 'MM-DD HH24:MI') AS ${q(name)}`
      : `DATE_FORMAT(${q(name)}, '%m-%d %H:%i') AS ${q(name)}`;
  /** One text for each row: name, next or that it is gone, the times of its run, `began` if it has begun, and how many were left out. */
  const rows = async (where = "1 = 1") => {
    const found = await ask(
      `SELECT name, gone_at, ${["next", "due_first", "due_last"].map(shown).join(", ")}, began, left_out ` +
        `FROM sys_schedule WHERE ${where} ORDER BY workspace_id, name`,
    );
    return found.map(({ name, gone_at: gone, next, due_first: first, due_last: last, began, left_out: left }) =>
      [
        name,
        gone === null ? next : "gone",
        first === null ? "no run" : `${first} to ${last}`,
        ...(began ? ["began"] : []),
        Number(left),
      ].join(" | "),
    );
  };
  const jobs = () =>
    ask("SELECT workspace_id, id, name, state, input, asker, request FROM sys_job ORDER BY workspace_id, at, id");
  const now = engine === "postgres" ? "clock_timestamp()" : "UTC_TIMESTAMP(3)";
  const ago = (seconds: number) =>
    engine === "postgres" ? `${now} - interval '${seconds} seconds'` : `${now} - INTERVAL ${seconds} SECOND`;
  /** A process of this plan runs. */
  const runs = async (database: Database, id: string, plan?: string) => {
    const usual = { release: "1", role: "web", name: "web" } as const;
    const about = plan === undefined ? usual : { ...usual, plan };
    assert.equal(await announce(database, { finished: [] } as never, id, about), undefined);
  };
  /** This process said nothing for so long. */
  const silent = (id: string, seconds: number) =>
    ask(`UPDATE sys_process SET seen_at = ${ago(seconds)} WHERE id = '${id}'`);
  return { ask, pool, open, rows, jobs, runs, silent, ago, q, addCompanies, options };
}
