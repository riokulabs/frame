// A database of the framework before and after its next form, with servers of both versions as processes.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { type DatabaseOptions, type Engine, openPool } from "../../src/connect/connect.ts";
import { usualWaits } from "../../src/run/carry-out.ts";
import type { KnownForms } from "../../src/run/forms.ts";
import { contractWithin, expandWithin } from "../../src/run/run.ts";
import { age, day, first } from "./contracting.ts";
import { historyOf, startWith } from "./history.ts";
import { proxyTo } from "./proxy.ts";
import { askServer } from "./tables-on-server.ts";

const both = (sql: string) => ({ postgres: sql, mariadb: sql });
const state = both("varchar(20)");
/** The state of a member moves into another column. */
const known: KnownForms = {
  own: 2,
  reaches: { form: 1, version: "1.4.0" },
  forms: [
    {
      ...{ form: 2, version: "2.0.0" },
      expand: [{ kind: "column", table: "sys_trial_member", name: "new_state", type: state }],
      contract: [
        { kind: "fill", table: "sys_trial_member", column: "new_state", value: both("old_state"), by: ["id"] },
        { kind: "required", table: "sys_trial_member", column: "new_state", type: state },
        {
          kind: "remove",
          table: "sys_trial_member",
          column: { name: "old_state", type: state },
          loses: { what: "the old state of members" },
        },
        {
          kind: "remove",
          table: "sys_trial_member",
          column: { name: "old_note", standard: both("''") },
          loses: "nothing",
        },
      ],
    },
  ],
};

/** As a version made it that knows form 1, with a table that later versions change. */
export async function twoForms(t: TestContext, engine: Engine) {
  const servers: ChildProcess[] = [];
  // What is registered first runs first, and no database is dropped that a server still uses.
  t.after(() => Promise.all(servers.map(kill)));
  const history = await historyOf(t, first);
  const [{ database }, { database: isolated }] = [
    await startWith(t, engine, history),
    await startWith(t, engine, history),
  ];
  for (const each of [database, isolated]) {
    await askServer(
      each,
      "CREATE TABLE sys_trial_member (id varchar(20) PRIMARY KEY, old_state varchar(20) NOT NULL, old_note varchar(20) NOT NULL)",
    );
  }
  const agreed = { by: "target", forms: [2] } as const;
  const waits = { ...usualWaits, silentMs: 300 };
  return {
    ...{ database, isolated },
    /** Both, and only the first one is contracted later. */
    async expand() {
      for (const each of [database, isolated]) {
        assert.ok((await expandWithin({ database: each, history }, waits, known)).ok);
      }
    },
    contract: (through = database) => contractWithin({ database: through, history, agreed }, waits, known),
    withoutYes: () => contractWithin({ database, history }, waits, known),
    aDayLater: () => age(database, day, "form 2"),
    server: (own: number) => serverOf(servers, database, { own, history, isolated: isolated.name }),
  };
}

async function kill(server: ChildProcess): Promise<void> {
  if (server.exitCode === null && server.signalCode === null) {
    const isGone = once(server, "exit");
    server.kill("SIGKILL");
    await isGone;
  }
}

async function serverOf(servers: ChildProcess[], database: DatabaseOptions, about: object) {
  const { password, ...others } = database;
  const TEST_OPTIONS = JSON.stringify({ ...others, ...about, id: randomUUID(), password: password?.reveal() });
  const child = spawn(process.execPath, [join(import.meta.dirname, "form-process.ts")], {
    env: { TEST_OPTIONS },
    stdio: ["pipe", "pipe", "inherit"],
  });
  servers.push(child);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const answer = async () => JSON.parse(String((await lines.next()).value ?? '"gone"'));
  return {
    /** "ready", or the code of the reason why it does not run. */
    begins: await answer(),
    async says(line: string) {
      child.stdin.write(`${line}\n`);
      return answer();
    },
    dies: () => kill(child),
  };
}

export const numbersOf = async (database: DatabaseOptions) =>
  Object.values((await askServer(database, "SELECT begun, expanded, oldest, filled FROM sys_form"))[0] ?? {}).map(
    Number,
  );
/** Whether a statement that begins like this waits for a lock. MariaDB says only that it runs. */
export const isWaitingWith = async (database: DatabaseOptions, statement: string): Promise<boolean> =>
  (
    await askServer(
      database,
      database.engine === "postgres"
        ? `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '${statement}%'`
        : `SELECT 1 FROM information_schema.processlist WHERE info LIKE '${statement}%'`,
    )
  ).length > 0;
/** A process waits to write its row, because `contract` lets none start at this moment. */
export const startsToWait = (database: DatabaseOptions) => isWaitingWith(database, "INSERT INTO sys_process");

/** For each connection that begins meanwhile, on the whole server. No other file with a database runs on it at the same time. */
export async function withoutSnapshotIsolation<T>(database: DatabaseOptions, work: () => Promise<T>): Promise<T> {
  if (database.engine === "postgres") {
    return work();
  }
  try {
    await askServer(database, "SET GLOBAL innodb_snapshot_isolation = 0");
    const [begins] = await askServer(database, "SELECT @@SESSION.innodb_snapshot_isolation AS value");
    assert.equal(Number(begins?.["value"]), 0, "A new connection still has it.");
    return await work();
  } finally {
    await askServer(database, "SET GLOBAL innodb_snapshot_isolation = 1");
  }
}

const closes = { postgres: "LOCK TABLE sys_process", mariadb: "SELECT count(*) FROM sys_process FORCE INDEX" };
/** Another server has written its row and saves it only when `contract` waits for that. Gives what `contract` answers. */
export async function savedWhileContractWaits(
  database: DatabaseOptions,
  contract: () => ReturnType<typeof contractWithin>,
  insert: string,
) {
  const pool = await openPool({ ...database, max: 1 });
  const answers: Awaited<ReturnType<typeof contract>>[] = [];
  let running: Promise<unknown> | undefined;
  try {
    await pool.use(async ({ query }) => {
      await query("BEGIN", []);
      await query(insert, []);
      running = contract().then((answer) => answers.push(answer));
      await until(() => isWaitingWith(database, closes[database.engine]), "It did not wait for the row.");
      await query("COMMIT", []);
    });
    await until(
      async () => answers.length > 0,
      "It did not see the older server in time, went on, and waits for it now.",
    );
  } finally {
    await pool.close();
    await askServer(database, "DELETE FROM sys_process"); // Or one that went on would wait for a minute.
    await running;
  }
  return answers[0];
}
export async function until(isTrue: () => Promise<boolean>, what: string): Promise<void> {
  const end = performance.now() + 15_000;
  while (!(await isTrue())) {
    assert.ok(performance.now() < end, what);
    await setImmediate(); // Some only look at what this process has, and something else has to change that.
  }
}
/** Each server has begun and ended a whole sign of life since. The first one can have begun before. */
async function untilNewSigns(database: DatabaseOptions): Promise<void> {
  const seen = async () =>
    new Map(
      (await askServer(database, "SELECT id, seen_at FROM sys_process")).map((row) => [
        row["id"],
        String(row["seen_at"]),
      ]),
    );
  for (const _ of ["one that may have begun before", "a whole one"]) {
    const before = await seen();
    await until(async () => {
      const now = await seen();
      return [...before].every(([id, at]) => now.get(id) !== at);
    }, "A server gave no sign.");
  }
}

/** `contract`, with a way to know that it has looked at the servers since. */
export async function watchedContract(
  t: TestContext,
  { database, contract }: Pick<Awaited<ReturnType<typeof twoForms>>, "database" | "contract">,
) {
  const proxy = await proxyTo(t, database);
  // It says this each time before it asks something.
  const questions = () => proxy.said().split(/SET NAMES utf8mb4|SET search_path/u).length;
  let isOver = false;
  const running = contract(proxy.options).finally(() => {
    isOver = true;
  });
  return {
    running,
    /** Every server has given a new sign, and after that it has looked twice. */
    async stillWaits(): Promise<boolean> {
      await untilNewSigns(database);
      const before = questions();
      await until(async () => isOver || questions() > before + 2, "It asked nothing any more.");
      return !isOver;
    },
  };
}
