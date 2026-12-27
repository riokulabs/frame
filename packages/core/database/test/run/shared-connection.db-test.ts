// What a running app asks by itself, seen on the line. A program such as PgBouncer can stand there and give each transaction
// another connection, so whatever is sent outside of one stays with somebody else.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Database, openDatabase } from "../../src/connect/connect.ts";
import { accountProblem } from "../../src/database-account.ts";
import { clockOf } from "../../src/run/clock.ts";
import { lookAtDatabases } from "../../src/run/look.ts";
import { makeMissingMonths } from "../../src/run/missing-months.ts";
import { announce, fits, listFits, startSigns, withdraw } from "../../src/run/run.ts";
import { isConflict } from "../../src/transaction/transaction.ts";
import { expanded, first } from "../support/contracting.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { proxyTo } from "../support/proxy.ts";
import { acme, idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

/** From the beginning of a transaction to its end. */
const transactions = {
  postgres: /BEGIN ISOLATION LEVEL [\s\S]*?(?:COMMIT(?!TED)|ROLLBACK)/gu,
  mariadb: /START TRANSACTION READ [\s\S]*?(?:COMMIT(?!TED)|ROLLBACK)/gu,
};
/** A question about a table, the clock or the account, or a call. On MariaDB each transaction says its settings before it begins. */
const questions = {
  postgres: /(?:SELECT|INSERT|UPDATE|DELETE|CALL|SET) (?!client_encoding)[^\0]*/gu,
  mariadb: /(?:SELECT|INSERT|UPDATE|DELETE|CALL) [^\0]*/gu,
};
/** Asked when a connection is opened, and to hear if the server is there. They set nothing and read no table. */
const ofTheLine = /^SELECT (?:1|VERSION\(\) AS version|current_setting\('server_version_num'\).*)$/u;
/** Between two uses of a connection. On one that others get, it only sets back what nobody there may rely on. */
const cleaning =
  "CLOSE ALL; SET SESSION AUTHORIZATION DEFAULT; RESET ALL; UNLISTEN *; SELECT pg_catalog.pg_advisory_unlock_all(); " +
  "DISCARD TEMP; DISCARD SEQUENCES";
/** The last month that is there. */
const last = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 6, 1)).toISOString().slice(0, 7);
const dropLast = {
  postgres: `DROP TABLE sys_commit_${last.replace("-", "")}`,
  mariadb: `ALTER TABLE sys_commit DROP PARTITION p${last.replace("-", "")}`,
};
const never = () => assert.fail("nothing is wrong here");

for (const engine of engines) {
  test(`${engine}: (S) each question of a running app stands in a transaction, and nothing is set outside of one`, async (t) => {
    const { database: records, history } = await expanded(t, engine, first);
    const list = await emptyDatabase(t, engine);
    const lineToRecords = await proxyTo(t, records);
    const lineToList = await proxyTo(t, list);
    const open: Database[] = [];
    const opened = async (options: typeof records) => {
      const database = await openDatabase({ ...options, max: 1 });
      open.push(database);
      return database;
    };
    try {
      const database = await opened(lineToRecords.options);
      const control = await opened(lineToList.options);
      const signal = AbortSignal.timeout(20_000);
      const signs = async () => {
        const failed: string[] = [];
        const renewed = Promise.withResolvers<void>();
        const running = startSigns(
          database,
          {
            ...{ history, processId: idOf(1), onFailure: (code) => failed.push(code) },
            ...{ clock: { renew: async () => renewed.resolve() }, onManyConnections: never },
          },
          { everyMs: 20, answerMs: 5000, silentMs: 60_000, againMs: 1000, waitMs: 2000 },
        );
        running.checkRelease(never);
        await renewed.promise;
        await running.stop();
        assert.deepEqual(failed, []);
      };
      const months = async () => {
        await askServer(records, dropLast[engine]);
        assert.deepEqual(await makeMissingMonths(database, [], signal), { ahead: 6, error: undefined });
      };
      const asked: Readonly<Record<string, () => Promise<unknown>>> = {
        "the sign at the start": () => announce(database, history, idOf(1)),
        "whether the release fits": async () => assert.equal(await fits(database, history), undefined),
        "the signs of life": signs,
        "the time": () => clockOf(database, never).start(),
        "the state of the app": () => lookAtDatabases({ database, control, history }, signal),
        "where the list of companies is": () => listFits(database, undefined),
        "whether the list went to another database": () => listFits(database, lineToList.options),
        "the account": () => accountProblem(database),
        "the months of the history": months,
        "the end": () => withdraw(database, idOf(1)),
      };
      const outside: Record<string, readonly string[]> = {};
      for (const [name, ask] of Object.entries(asked)) {
        const before = [lineToRecords.said().length, lineToList.said().length] as const;
        await ask();
        const said = lineToRecords.said().slice(before[0]) + lineToList.said().slice(before[1]);
        const left = said.replace(transactions[engine], "").replaceAll(cleaning, "").match(questions[engine]) ?? [];
        const found = left.map((text) => text.replace(/\s+/gu, " ").trim()).filter((text) => !ofTheLine.test(text));
        // Without this, a question that was not seen at all would look right.
        const hasOne = said.search(transactions[engine]) !== -1;
        // The sign is saved before the release looks whether a newer one began. In one transaction, neither would see the other.
        const together = said
          .match(transactions[engine])
          ?.filter((text) => /INSERT INTO sys_process[\s\S]*sys_migration/u.test(text));
        assert.deepEqual(together, []);
        outside[name] = [...(hasOne ? [] : ["no transaction"]), ...found.map((text) => text.slice(0, 60))];
      }
      assert.deepEqual(outside, Object.fromEntries(Object.keys(asked).map((name) => [name, []])));
    } finally {
      await Promise.all(open.map((one) => one.close(AbortSignal.timeout(2000))));
    }
  });

  test(`${engine}: a month whose table somebody holds is tried once for each pause, and no more often`, async (t) => {
    const { database: direct } = await expanded(t, engine, first);
    const proxy = await proxyTo(t, direct);
    await askServer(direct, dropLast[engine]);
    const reader = await openDatabase(direct);
    const database = await openDatabase({ ...proxy.options, max: 1 });
    const isRead = Promise.withResolvers<void>();
    const isTried = Promise.withResolvers<void>();
    try {
      const reading = reader.read(acme, async ({ build, rows }) => {
        await rows(build.selectFrom("sys_commit").select("id").where("workspace_id", "=", acme), { id: "id" });
        isRead.resolve();
        await isTried.promise;
      });
      await isRead.promise;
      const { ahead, error } = await makeMissingMonths(database, [10, 10], AbortSignal.timeout(20_000));
      isTried.resolve();
      await reading;
      assert.deepEqual([ahead, isConflict(error)], [5, true]);
      assert.equal(proxy.said().split("CALL sys_add_month").length - 1, 3);
    } finally {
      isTried.resolve();
      await Promise.all([reader, database].map((one) => one.close(AbortSignal.timeout(2000))));
    }
  });
}
