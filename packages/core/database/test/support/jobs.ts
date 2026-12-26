// Gives a test the table of jobs on the server that test:db started, and processes that take from it.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { type Database, type Engine, openDatabase, openPool, type Pool } from "../../src/connect/connect.ts";
import { jobStoreOf } from "../../src/jobs/jobs.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { modelOf } from "../fixtures/helpdesk-model.ts";
import { emptyDatabase } from "./empty-database.ts";
import { acme, idOf } from "./tables.ts";

export interface JobRow {
  readonly workspace?: string;
  readonly state?: string;
  /** In how many seconds, or how many ago when it is below zero. */
  readonly at?: number;
  readonly token?: string;
  readonly try?: number;
  readonly lost?: number;
  readonly form?: number;
  readonly name?: string;
}

/** `store` and `other` are two servers of one app, each with connections of its own. */
export async function prepareJobs(t: TestContext, engine: Engine) {
  const opened: (Database | Pool)[] = [];
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => Promise.all(opened.map((one) => one.close(AbortSignal.timeout(2000)))));
  const options = await emptyDatabase(t, engine);
  const pool = await openPool({ ...options, max: 2 });
  opened.push(pool);
  const ask = (text: string) => pool.use(async ({ query }) => (await query(text, [])).rows.map((row) => ({ ...row })));
  const built = tablesOf(engine, modelOf());
  assert.ok(built.ok);
  for (const statement of createStatements(engine, built.tables)) {
    await ask(statement);
  }
  /** Another program that uses this database. */
  const open = async () => {
    const database = await openDatabase({ ...options, max: 2 });
    opened.push(database);
    return database;
  };
  const now = engine === "postgres" ? "clock_timestamp()" : "UTC_TIMESTAMP(3)";
  const inSeconds = (seconds: number) =>
    engine === "postgres"
      ? `${now} + interval '${seconds} seconds'`
      : `${now} + INTERVAL ${seconds * 1000} * 1000 MICROSECOND`;
  const add = async (rows: readonly (JobRow & { readonly number: number })[]) => {
    const values = rows.map((row) => {
      const at = inSeconds(row.at ?? 0);
      const token = row.token === undefined ? "NULL" : `'${row.token}'`;
      return (
        `('${row.workspace ?? acme}', '${idOf(row.number)}', '${row.name ?? "ticket.confirm"}', '${row.state ?? "waiting"}', ${at}, ${at}, ` +
        `'{"ticket": ${row.number}}', '{"kind": "member"}', 'request-1', ${token}, ${row.try ?? 0}, ${row.lost ?? 0}, ${row.form ?? 1})`
      );
    });
    const columns = "workspace_id, id, name, state, at, first_due, input, asker, request, token, try, lost, form";
    await ask(`INSERT INTO sys_job (${columns}) VALUES ${values.join(", ")}`);
  };
  /** What changes in a row. `seconds`: until `at`, by the time of the database. `|| 0`, because -0 is not equal to 0. */
  const rows = async () => {
    const seconds =
      engine === "postgres" ? `EXTRACT(EPOCH FROM at - ${now})` : `TIMESTAMPDIFF(MICROSECOND, ${now}, at) / 1000000`;
    const found = await ask(
      `SELECT workspace_id, id, state, token, try, lost, code, ${seconds} AS seconds FROM sys_job ORDER BY id, workspace_id`,
    );
    return found.map((row) => ({
      ...{ workspace: String(row.workspace_id), id: String(row.id), state: String(row.state), token: row.token },
      ...{
        try: Number(row.try),
        lost: Number(row.lost),
        code: row.code,
        seconds: Math.round(Number(row.seconds)) || 0,
      },
    }));
  };
  /** What a process of its own got. */
  const run = async (mode: string, workspace: string) => {
    const { password, ...others } = options;
    const TEST_OPTIONS = JSON.stringify({ ...others, password: password?.reveal(), mode, workspace });
    const program = join(import.meta.dirname, "job-process.ts");
    const { stdout } = await promisify(execFile)(process.execPath, [program], {
      env: { TEST_OPTIONS },
      timeout: 40_000,
    });
    return stdout.split("\n").filter((line) => line !== "");
  };
  const move = (seconds: number, where: string) => ask(`UPDATE sys_job SET at = ${inSeconds(seconds)} WHERE ${where}`);
  /** A process said so many seconds ago that it knows this name. */
  const noted = (name: string, ago: number) =>
    ask(`INSERT INTO sys_job_name (name, known) VALUES ('${name}', ${inSeconds(-ago)})`);
  /** A job of this request started another one so many seconds ago, and none since. */
  const counted = (workspace: string, request: string, ago: number) =>
    ask(
      `INSERT INTO sys_job_count (workspace_id, request, count, at) VALUES ('${workspace}', '${request}', 7, ${inSeconds(-ago)})`,
    );
  return {
    ask,
    options,
    pool,
    add,
    rows,
    run,
    move,
    noted,
    counted,
    open,
    store: jobStoreOf(await open()),
    other: jobStoreOf(await open()),
  };
}
