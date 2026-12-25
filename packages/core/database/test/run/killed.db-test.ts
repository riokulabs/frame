// RFC 19 rules 19 to 22, 30 and 61: a run that was killed goes on, and ends as one without a stop.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import { usualWaits } from "../../src/run/carry-out.ts";
import { expand, expandWithin } from "../../src/run/run.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf, journalOn, letLeaseEnd, namesOf, outcomeOf, start } from "../support/history.ts";
import { mortal } from "../support/mortal.ts";
import { recordsOf } from "../support/records.ts";
import {
  begun,
  everything,
  holding,
  isWaiting,
  more,
  onlyIndex,
  plans,
  secret,
  until,
} from "../support/stopped-runs.ts";
import { acme } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

const wasCut = { code: "database.unavailable" };
const isDone = "UPDATE sys_migration SET";
/** Doing these a second time changes nothing, so the next run does not look whether the dead one did them. */
const isHarmless = /SET DEFAULT|DROP NOT NULL|MODIFY COLUMN|VALIDATE CONSTRAINT/;
const twice = (changes: readonly string[], what: RegExp) =>
  changes.flatMap((change) => (what.test(change) ? [change, change] : [change]));

for (const engine of engines) {
  test(`${engine}: RFC 19 rules 16, 20 and 21: cut off before and after each change, it ends as one without a stop`, async (t) => {
    const history = await historyOf(t, ...plans);
    const longer = await historyOf(t, ...plans, more);
    const withMore = { finished: [...history.finished, ...longer.finished.slice(2)] };
    const whole = await begun(t, engine, history);
    const calm = await mortal(t, whole);
    await outcomeOf(expand({ database: calm.options, history }));
    const steps = calm.heard.filter((change) => change !== isDone);
    assert.ok(steps.length >= 9, steps.join("\n"));
    assert.deepEqual(await outcomeOf(expand({ database: whole, history: withMore })), namesOf(withMore).slice(2));

    const database = await begun(t, engine, history);
    const heard: string[] = [];
    let files = history;
    for (const at of steps) {
      for (const when of ["before", "after"] as const) {
        const { options, heard: now } = await mortal(t, database, { at, when });
        await assert.rejects(expand({ database: options, history: files }), wasCut, `${when} ${at}`);
        assert.deepEqual(await outcomeOf(expand({ database, history: files })), ["migration.running"]);
        heard.push(...now);
        await askServer(database, letLeaseEnd);
        // From now on there is one more in the files.
        files = withMore;
      }
    }
    const last = await mortal(t, database);
    assert.deepEqual(await outcomeOf(expand({ database: last.options, history: files })), namesOf(files).slice(1));
    // The last step came to its end, and not into the journal.
    heard.push(...last.heard.slice(0, last.heard.indexOf(isDone)));
    // Whatever cannot be done twice came to the server once.
    assert.deepEqual(
      heard.filter((change) => change !== isDone),
      twice(steps, isHarmless),
    );
    assert.deepEqual(await everything(database), await everything(whole));
  });

  test(`${engine}: RFC 19 rule 21: cut off after each step that ended, it does the next one and no other again`, async (t) => {
    const history = await historyOf(t, ...plans);
    const [whole, database] = [await begun(t, engine, history), await begun(t, engine, history)];
    const calm = await mortal(t, whole);
    await outcomeOf(expand({ database: calm.options, history }));
    const heard: string[] = [];
    let stops = 0;
    for (; stops < 100; stops += 1) {
      const run = await mortal(t, database, { at: isDone, when: "after" });
      const outcome = await outcomeOf(expand({ database: run.options, history })).catch((error) => error.code);
      heard.push(...run.heard);
      if (outcome !== wasCut.code) {
        assert.deepEqual(outcome, namesOf(history).slice(1));
        break;
      }
      await askServer(database, letLeaseEnd);
    }
    assert.equal(stops, calm.heard.filter((change) => change === isDone).length);
    assert.deepEqual(heard, calm.heard);
    assert.deepEqual(await everything(database), await everything(whole));
  });

  test(`${engine}: RFC 19 rule 61: a first run that is cut off after each change goes on with the model it began with`, async (t) => {
    const history = await historyOf(t, plans[0]);
    const longer = await historyOf(t, ...plans);
    const withMore = { finished: [...history.finished, ...longer.finished.slice(1)] };
    const [whole, database] = [await emptyDatabase(t, engine), await emptyDatabase(t, engine)];
    const calm = await mortal(t, whole);
    await outcomeOf(expand({ database: calm.options, history }));
    await outcomeOf(expand({ database: whole, history: withMore }));
    const steps = calm.heard.filter((change) => change !== isDone);
    const heard: string[] = [];
    for (const [index, at] of steps.entries()) {
      const run = await mortal(t, database, { at, when: "after" });
      await assert.rejects(expand({ database: run.options, history: index === 0 ? history : withMore }), wasCut, at);
      heard.push(...run.heard);
      await askServer(database, letLeaseEnd);
    }
    assert.deepEqual(await outcomeOf(expand({ database, history: withMore })), namesOf(withMore));
    assert.deepEqual(
      heard.filter((change) => change !== isDone),
      steps,
    );
    assert.deepEqual(await everything(database), await everything(whole));
  });

  test(`${engine}: RFC 19 rules 19 and 20: cut off in each step that waits, the next run lets the server end it first`, async (t) => {
    const history = await historyOf(t, ...plans);
    const [whole, database] = [await begun(t, engine, history), await begun(t, engine, history)];
    const calm = await mortal(t, whole);
    await outcomeOf(expand({ database: calm.options, history }));
    const heard: string[] = [];
    const errors: unknown[] = [];
    for (let isOver = false; !isOver; ) {
      const letGo = await holding(t, database);
      const dead = await mortal(t, database);
      // The step of the dead run goes on waiting, however slow the test is.
      const dying = expandWithin({ database: dead.options, history }, { ...usualWaits, lockMs: 60_000 }).then(
        () => {
          isOver = true;
        },
        (error) => errors.push(error),
      );
      await until("a step waits, or all are done", async () => isOver || (await isWaiting(database)));
      if (!isOver) {
        dead.kill();
        await dying;
        assert.ok(await isWaiting(database), "the server gave the step up");
        await askServer(database, letLeaseEnd);
        // It only waits, writes that the step ended, and stops.
        const stop = new AbortController();
        const next = await mortal(
          t,
          database,
          undefined,
          (change) => change === isDone && stop.abort(new Error("enough")),
        );
        const running = expand({ database: next.options, history, signal: stop.signal }).then(
          () => {
            isOver = true; // That was the last step, so nothing was left to stop.
          },
          (error) => assert.match(String(error), /enough/),
        );
        await until("the next run asked twice", () => next.asked() >= 2);
        assert.deepEqual(next.heard, []);
        await letGo();
        await running;
        heard.push(...dead.heard, ...next.heard);
      } else {
        await letGo();
        heard.push(...dead.heard);
      }
    }
    assert.ok(errors.length >= 5, String(errors.length));
    // `VALIDATE` waits for nobody, so no run was cut off in it.
    assert.deepEqual(heard, twice(calm.heard, /SET DEFAULT|DROP NOT NULL|MODIFY COLUMN/));
    assert.deepEqual(await everything(database), await everything(whole));
    assert.doesNotMatch(inspect([errors, await journalOn(database)], { depth: 9 }), new RegExp(secret));
  });

  test(`${engine}: RFC 19 rule 19: a process that is gone while its index is built is followed by one that ends the work`, async (t) => {
    const { history, database } = await start(t, engine, ...onlyIndex);
    await recordsOf(database).add("ticket", acme, 1);
    const letGo = await holding(t, database);
    const child = fork(join(import.meta.dirname, "../support/run-process.ts"), { timeout: 60_000 });
    const gone = once(child, "exit");
    child.send({ database, password: database.password?.reveal(), history });
    await until("the step waits for the table", () => isWaiting(database));
    child.send("vanish");
    assert.deepEqual(await gone, [0, null]);
    assert.ok(await isWaiting(database), "the server gave the step up");
    assert.deepEqual(await outcomeOf(expand({ database, history })), ["migration.running"]);
    await askServer(database, letLeaseEnd);
    const next = await mortal(t, database);
    const running = outcomeOf(expand({ database: next.options, history }));
    await until("the next run asked twice", () => next.asked() >= 2);
    await letGo();
    assert.deepEqual(await running, namesOf(history).slice(1));
    assert.deepEqual(next.heard, [isDone]);
    const whole = await start(t, engine, ...onlyIndex);
    await outcomeOf(expand(whole));
    assert.deepEqual(await tablesOnServer(database), await tablesOnServer(whole.database));
  });

  test(`${engine}: RFC 19 rule 30: a run that is told to stop ends its step, begins no other, and gives the lease back`, async (t) => {
    const history = await historyOf(t, ...plans);
    const [whole, database] = [await begun(t, engine, history), await begun(t, engine, history)];
    const calm = await mortal(t, whole);
    await outcomeOf(expand({ database: calm.options, history }));
    const reason = new Error("told to stop");
    // Before it began, nobody hears of it.
    const early = { ...database, port: 1 };
    await assert.rejects(expand({ database: early, history, signal: AbortSignal.abort(reason) }), reason);
    const stop = new AbortController();
    const run = await mortal(t, database, undefined, (change) => {
      if (change === calm.heard[2]) {
        stop.abort(reason);
      }
    });
    await assert.rejects(expand({ database: run.options, history, signal: stop.signal }), reason);
    assert.deepEqual(run.heard, calm.heard.slice(0, calm.heard.indexOf(isDone, 2) + 1));
    // Nobody has to wait for the lease.
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
    assert.deepEqual(await everything(database), await everything(whole));
  });

  if (engine === "postgres") {
    const indexes = `SELECT c.relname AS "table", x.relname AS name, i.indisvalid AS valid FROM pg_index i
      JOIN pg_class x ON x.oid = i.indexrelid JOIN pg_class c ON c.oid = i.indrelid
      WHERE x.relname LIKE 'sys_ix_ticket%'`;
    const breakBuild = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = current_database() AND query LIKE 'CREATE INDEX%' AND pid <> pg_backend_pid()`;
    /**
     * The server drops the connection when the index is there, and not valid yet. `before` runs right before that. A run
     * that only loses its connection connects again, and drops the index itself.
     */
    async function leaveInvalid(
      t: TestContext,
      database: DatabaseOptions,
      build: () => Promise<unknown>,
      before = () => {},
    ) {
      const letGo = await holding(t, database);
      const building = build();
      await until("the index is there", async () => (await askServer(database, indexes)).some(({ valid }) => !valid));
      before();
      await askServer(database, breakBuild);
      await building;
      await letGo();
    }

    test("postgres: RFC 19 rule 22: an index that was left invalid is built again", async (t) => {
      const { history, database } = await start(t, engine, ...onlyIndex);
      await recordsOf(database).add("ticket", acme, 1, { due_at: "2026-12-23 10:00:00" });
      const isValid = async () => (await askServer(database, indexes)).map(({ valid }) => valid);
      const dead = await mortal(t, database);
      const dying = () => assert.rejects(expand({ database: dead.options, history }), wasCut);
      await leaveInvalid(t, database, dying, dead.kill);
      assert.deepEqual(await isValid(), [false]);
      await askServer(database, letLeaseEnd);
      const next = await mortal(t, database);
      assert.deepEqual(await outcomeOf(expand({ database: next.options, history })), namesOf(history).slice(1));
      const words = next.heard.map((change) => change.replace(/ CONCURRENTLY.*/, ""));
      assert.deepEqual(words, ["DROP INDEX", "CREATE INDEX", isDone]);
      assert.deepEqual(await isValid(), [true]);
    });

    test("postgres: (S) RFC 19 rule 22: an index that no run began stays, whether it is valid or not", async (t) => {
      const { history, database } = await start(t, engine, ...onlyIndex);
      const whole = await start(t, engine, ...onlyIndex);
      await outcomeOf(expand(whole));
      const [ours] = await askServer(whole.database, indexes);
      const name = String(ours?.name);
      await askServer(database, "CREATE TABLE by_hand_too (a int)", `CREATE INDEX "${name}" ON by_hand_too (a)`);
      // The name is taken, so the step cannot be done.
      await assert.rejects(expand({ database, history }), { name: "DatabaseError" });
      assert.deepEqual(await askServer(database, indexes), [{ table: "by_hand_too", name, valid: true }]);

      const other = await start(t, engine, ...onlyIndex);
      await recordsOf(other.database).add("ticket", acme, 1);
      await leaveInvalid(t, other.database, () =>
        askServer(other.database, `CREATE INDEX CONCURRENTLY "${name}" ON ticket (due_at)`).catch(() => {}),
      );
      const outcome = await expand(other);
      assert.ok(!outcome.ok);
      assert.deepEqual(
        outcome.problems.map(({ code, where }) => ({ code, where })),
        [{ code: "migration.unknown_table", where: [{ place: `index ${name}` }] }],
      );
      assert.deepEqual(await askServer(other.database, indexes), [{ table: "ticket", name, valid: false }]);
    });
  }
}
