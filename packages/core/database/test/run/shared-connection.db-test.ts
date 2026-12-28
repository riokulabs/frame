// What a running app asks by itself, seen on the line. A program such as PgBouncer can stand there and give each transaction
// another connection, so whatever is sent outside of one stays with somebody else.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Database, type Engine, openDatabase } from "../../src/connect/connect.ts";
import { accountProblem } from "../../src/database-account.ts";
import { clockOf } from "../../src/run/clock.ts";
import { lookAtDatabases } from "../../src/run/look.ts";
import { makeMissingMonths } from "../../src/run/missing-months.ts";
import { announce, fits, listFits, startSigns, withdraw } from "../../src/run/run.ts";
import { numberOf, proofOfSettings, settingsThatStay } from "../../src/transaction/settings.ts";
import { expanded, first } from "../support/contracting.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { cleaning, proxyTo } from "../support/proxy.ts";
import { idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

/** From the beginning of a transaction to its end. */
const transactions = {
  postgres: /BEGIN ISOLATION LEVEL [\s\S]*?(?:COMMIT(?!TED)|ROLLBACK)/gu,
  mariadb: /SET NAMES [^\0]* autocommit = 0[\s\S]*?(?:COMMIT(?!TED)|ROLLBACK)/gu,
};
/** A question about a table, the clock or the account, or a call. On MariaDB each transaction says its settings before it begins. */
const questions = {
  postgres: /(?:SELECT|INSERT|UPDATE|DELETE|CALL|SET) (?!client_encoding)[^\0]*/gu,
  mariadb: /(?:SELECT|INSERT|UPDATE|DELETE|CALL) [^\0]*/gu,
};
/** Asked when a connection is opened, and to hear if the server is there. They set nothing and read no table of the app. */
const ofTheLine =
  /^SELECT (?:1|VERSION\(\) AS version|VARIABLE_VALUE AS members FROM information_schema\.GLOBAL_STATUS WHERE VARIABLE_NAME = 'WSREP_CLUSTER_SIZE'|current_setting\('server_version_num'\).*)$/u;
/** Given to a connection to the server itself, once it has said that it is one. A program in between never gets them. */
const stays = settingsThatStay;
const ofSettling = (engine: Engine) => [
  `SELECT ${numberOf[engine]} AS number`,
  `SELECT ${proofOfSettings[engine]} AS proof`,
];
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
        const left =
          said
            .replace(transactions[engine], "")
            .replaceAll(cleaning, "")
            .replaceAll(stays[engine], "")
            .match(questions[engine]) ?? [];
        const found = left
          .map((text) => text.replace(/\s+/gu, " ").trim())
          .filter((text) => !ofTheLine.test(text) && !ofSettling(engine).includes(text));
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

  test(`${engine}: (S) behind a program that shares connections, no setting is left on one that others get`, async (t) => {
    const { database: records } = await expanded(t, engine, first);
    for (const isShared of [false, true]) {
      const line = await proxyTo(t, records, isShared);
      const database = await openDatabase({ ...line.options, max: 1 });
      try {
        await database.read(idOf(1), async (session) => session.now());
      } finally {
        await database.close(AbortSignal.timeout(2000));
      }
      assert.equal(line.said().includes(stays[engine]), !isShared, `shared: ${isShared}`);
    }
  });
}
