// RFC 19 rules 12 and 58: a foreign key for a table that holds records.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Field } from "@unpublished/schema";
import { openPool } from "../../src/connect/connect.ts";
import { addKey } from "../../src/run/foreign-key.ts";
import { onServer, type Query } from "../../src/run/journal.ts";
import { takeLease } from "../../src/run/lease.ts";
import { expand } from "../../src/run/run.ts";
import { addKeyToOther, dropKeyToOther } from "../../src/run/sql.ts";
import { tablesOf } from "../../src/tables/tables.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection, realModel } from "../fixtures/real-model.ts";
import { engines } from "../support/empty-database.ts";
import { letLeaseEnd, namesOf, outcomeOf, start, withSameKeys } from "../support/history.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { askServer, goesAwayAt, tablesOnServer } from "../support/tables-on-server.ts";

const loose = { required: false, unique: false } as const;
const subject: Field = { ...app("fld_subject"), name: "subject", type: "string", max: 100, ...loose };
const owner: Field = {
  ...{ ...app("fld_owner"), name: "owner", type: "relation", target: app("col_team"), global: false },
  ...{ onDelete: "restrict", ...loose },
};
const team = realCollection(app("col_team"), "team", []);
const ticket = (...fields: Field[]) => realCollection(app("col_ticket"), "ticket", fields);

const recordsLeft = (error: unknown) => {
  assert.ok(error instanceof Error && "problem" in error, String(error));
  assert.equal((error.problem as { code: string }).code, "migration.records_left");
  return true;
};

for (const engine of engines) {
  test(`${engine}: RFC 19 rule 12: links that point nowhere or into another workspace leave no key`, async (t) => {
    const { database, history, add, change } = await start(
      t,
      engine,
      [[team, ticket(subject)], {}],
      [[team, ticket(subject, owner)], {}],
    );
    await add("team", acme, 1);
    await add("team", birch, 7);
    for (const number of [1, 2, 3]) {
      await add("ticket", acme, number, { subject: "olga@acme.test" });
    }
    // A run that was killed before the key left the column, and the new release wrote into it.
    const away = await goesAwayAt(t, database, "ADD CONSTRAINT", false);
    await assert.rejects(expand({ database: away, history }), { code: "database.unavailable" });
    const without = await tablesOnServer(database);
    await change("ticket", acme, 1, { owner_id: idOf(1) });
    await change("ticket", acme, 2, { owner_id: idOf(99) });
    await change("ticket", acme, 3, { owner_id: idOf(7) });
    await askServer(database, letLeaseEnd);
    const outcome = await expand({ database, history });
    assert.deepEqual(outcome, {
      ok: false,
      problems: [
        {
          code: "migration.records_left",
          message: "In 2 records of ticket, owner_id points to a record that is not there.",
          where: [2, 3].map((number) => ({ place: `ticket: workspace ${acme}: record ${idOf(number)}` })),
          fix: "Correct these records, and start again.",
        },
      ],
    });
    assert.deepEqual(await tablesOnServer(database), without);
    const journal = JSON.stringify(await askServer(database, "SELECT * FROM sys_migration"), (_, value) =>
      typeof value === "bigint" ? String(value) : value,
    );
    for (const secret of ["olga", birch, idOf(7), idOf(99)]) {
      assert.equal(journal.includes(secret), false, secret);
    }
    await change("ticket", acme, 2, { owner_id: null });
    await change("ticket", acme, 3, { owner_id: null });
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
    await assert.rejects(change("ticket", acme, 2, { owner_id: idOf(7) }), { code: "database.reference" });
  });

  test(`${engine}: RFC 19 rules 12 and 58: a link that breaks while the key is made takes it away again`, async (t) => {
    const { database, add, remove } = await start(t, engine, [[team, ticket(owner)], {}]);
    const built = tablesOf(engine, realModel(team, ticket(owner)));
    const table = built.ok ? built.tables.find(({ name }) => name === "ticket") : undefined;
    const key = table?.keys.find(({ kind }) => kind === "fk");
    assert.ok(table && key);
    const whole = await tablesOnServer(database);
    await askServer(database, ...dropKeyToOther(engine, table, key));
    const without = await tablesOnServer(database);
    assert.notDeepEqual(without, whole);
    const pool = await openPool({ ...database, max: 1 });
    let closed = 0;
    const make = (before: () => Promise<unknown>) =>
      onServer(pool, engine, (query) => {
        const watched: Query = async (statement, values) => {
          if (statement.includes("ADD CONSTRAINT")) {
            await before();
          }
          return query(statement, values);
        };
        const closeAfter = () => {
          closed += 1;
        };
        return addKey(
          { query: watched, closeAfter },
          engine,
          { does: "add-foreign-key", table, key },
          addKeyToOther(engine, table, key),
        );
      });
    try {
      await assert.rejects(
        make(() => add("ticket", acme, 1, { owner_id: idOf(99) })),
        recordsLeft,
      );
      assert.deepEqual(await tablesOnServer(database), without);
      // With such a link from the start, nothing is built: on a large table that takes long, for nothing.
      await assert.rejects(
        make(() => assert.fail("the key is made")),
        recordsLeft,
      );
      assert.equal(closed, 1);
      await remove("ticket", acme, 1);
      await make(async () => {});
      assert.deepEqual(withSameKeys(await tablesOnServer(database)), whole);
      assert.equal(closed, 2);
    } finally {
      await pool.close();
    }
  });

  test(`${engine}: RFC 19 rule 58: nobody else gets the connection of a step that closes it`, async (t) => {
    const { database } = await start(t, engine, [[team], {}]);
    const [own, others] =
      engine === "postgres"
        ? ["SELECT pg_backend_pid() AS id", "SELECT pid AS id FROM pg_stat_activity"]
        : ["SELECT CONNECTION_ID() AS id", "SELECT ID AS id FROM information_schema.PROCESSLIST"];
    const pool = await openPool({ ...database, max: 2 });
    const lease = await takeLease(pool, engine);
    const failed = new Error("the step failed");
    try {
      for (const end of [() => Promise.resolve(), () => Promise.reject(failed)]) {
        let id = "";
        const step = lease.hold(async (query, closeAfter) => {
          id = String((await query(own, [])).rows[0]?.id);
          closeAfter();
          await end();
        });
        await step.catch((error) => assert.equal(error, failed));
        const isOpen = async () => (await askServer(database, others)).some((row) => String(row.id) === id);
        for (let tries = 0; tries < 100 && (await isOpen()); tries += 1) {
          await sleep(20);
        }
        assert.match(id, /^\d+$/);
        assert.equal(await isOpen(), false);
      }
    } finally {
      await lease.giveBack();
      await pool.close();
    }
  });
}
