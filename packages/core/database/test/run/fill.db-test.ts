// RFC 19 rules 18, 31 and 32: records that are there get the fill value, in small transactions.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import type { Field } from "@unpublished/schema";
import type { DatabaseOptions, Engine } from "../../src/connect/connect.ts";
import type { FillTask } from "../../src/run/fill.ts";
import { expand } from "../../src/run/run.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { engines } from "../support/empty-database.ts";
import { fillingIn } from "../support/filling.ts";
import { journalOn, letLeaseEnd, namesOf, outcomeOf, type Plan, start } from "../support/history.ts";
import { secret } from "../support/stopped-runs.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

const ticket = (...fields: Field[]) => realCollection(app("col_ticket"), "ticket", fields);
const field = (name: string, rest: object, required = false) =>
  ({ ...app(`fld_${name}`), name, required, ...rest }) as Field;
const subject = field("subject", { type: "string", max: 100, unique: false });
const status: Field = {
  ...{ ...app("fld_status"), name: "status", type: "state", initial: app("st_open"), transitions: [] },
  states: [{ id: "st_open", name: "open", category: "active", effects: [] }],
};
/** Tickets get a state. */
const withState: readonly [Plan, Plan] = [
  [[ticket(subject)], {}],
  [[ticket(subject, status)], {}],
];
const columns = { fld_status: "status" };

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => idOf(from + index));
const batch = (workspaceId: string, from: number, to: number): FillTask => ({
  ...{ workspaceId, collection: app("col_ticket"), field: app("fld_status"), value: "st_open" },
  ids: range(from, to),
});
/** 1,500 tickets in one workspace and 1,000 in the other, with the same IDs. */
const batches = [batch(acme, 1, 1000), batch(acme, 1001, 1500), batch(birch, 1, 500), batch(birch, 501, 1000)];

const addMany = (database: DatabaseOptions, workspace: string, count: number) =>
  askServer(
    database,
    `INSERT INTO ticket (workspace_id, id, version, edit_version, created_at, updated_at, subject) VALUES ${range(
      1,
      count,
    )
      .map((id) => `('${workspace}', '${id}', 1, 1, '2026-12-23 10:00:00', '2026-12-23 10:00:00', 'a')`)
      .join(", ")}`,
  );
async function many(t: TestContext, engine: Engine) {
  const app = await start(t, engine, ...withState);
  await addMany(app.database, acme, 1500);
  await addMany(app.database, birch, 1000);
  return app;
}
/** How often the tickets were filled, and with what. */
const filled = (database: DatabaseOptions) =>
  askServer(
    database,
    `SELECT workspace_id, status, version, count(*) AS tickets FROM ticket
     GROUP BY workspace_id, status, version ORDER BY workspace_id`,
  ).then((rows) =>
    rows.map(({ version, tickets, ...row }) => ({ ...row, version: Number(version), tickets: Number(tickets) })),
  );
const allOnce = [
  { workspace_id: acme, status: "st_open", version: 2, tickets: 1500 },
  { workspace_id: birch, status: "st_open", version: 2, tickets: 1000 },
];
const isFillDone = async (database: DatabaseOptions) =>
  (await journalOn(database)).filter(({ step }) => step === "fill ticket.status").map(({ finished }) => !!finished);

for (const engine of engines) {
  test(`${engine}: RFC 19 rules 2, 31 and 32: a new state reaches 2,500 records, 1,000 at most and one workspace at a time`, async (t) => {
    const { database, history } = await many(t, engine);
    const { work, given } = fillingIn(database, columns);
    assert.deepEqual(await outcomeOf(expand({ database, history, work })), namesOf(history).slice(1));
    assert.deepEqual(given, batches);
    assert.deepEqual(await filled(database), allOnce);
    assert.deepEqual(await outcomeOf(expand({ database, history, work })), []);
    assert.equal(given.length, 4);
  });

  test(`${engine}: (S) RFC 19 rule 32: a record that has a value is never passed on, and 0 and false are values`, async (t) => {
    const fields = (required: boolean) => [
      field("subject", { type: "string", max: 100, unique: false }, required),
      field("score", { type: "integer", min: 0, max: 9, unique: false }, required),
      field("urgent", { type: "boolean" }, required),
    ];
    const value = (id: string, fill: string | number | boolean) => ({
      ...{ collection: app("col_ticket"), field: app(id), value: fill },
    });
    const values = [value("fld_subject", "none"), value("fld_score", 0), value("fld_urgent", false)];
    const { database, history, add, all } = await start(
      t,
      engine,
      [[ticket(...fields(false))], {}],
      [[ticket(...fields(true))], {}, { fill: values }],
    );
    const no = engine === "postgres" ? "false" : 0;
    // The same ID in both workspaces: one has everything, the other nothing.
    await add("ticket", acme, 1, { subject: "", score: 0, urgent: no });
    await add("ticket", birch, 1);
    await add("ticket", birch, 2, { subject: "a", score: 5 });
    const [full] = await all("ticket");
    const { work, given } = fillingIn(database, { fld_subject: "subject", fld_score: "score", fld_urgent: "urgent" });
    assert.deepEqual(await outcomeOf(expand({ database, history, work })), namesOf(history).slice(1));
    const inBirch = (index: number, ...ids: number[]) => ({
      ...{ workspaceId: birch, ...values[index], ids: ids.map(idOf) },
    });
    assert.deepEqual(
      given.toSorted((a, b) => (a.field.id < b.field.id ? -1 : 1)),
      [inBirch(1, 1), inBirch(0, 1), inBirch(2, 1, 2)],
    );
    assert.deepEqual((await all("ticket"))[0], full);
  });

  test(`${engine}: RFC 19 rules 20 and 32: a process that is gone between two batches leaves the rest to the next run`, async (t) => {
    const { database, history } = await many(t, engine);
    const child = fork(join(import.meta.dirname, "../support/fill-process.ts"), { timeout: 60_000 });
    const [said, gone] = [once(child, "message"), once(child, "exit")];
    child.send({ database, password: database.password?.reveal(), history, columns });
    const [before] = await said;
    assert.deepEqual(await gone, [0, null]);
    assert.deepEqual(await isFillDone(database), [false]);
    const { work, given } = fillingIn(database, columns);
    assert.deepEqual(await outcomeOf(expand({ database, history, work })), ["migration.running"]);
    await askServer(database, letLeaseEnd);
    assert.deepEqual(await outcomeOf(expand({ database, history, work })), namesOf(history).slice(1));
    assert.deepEqual(before, batches.slice(0, 2));
    assert.deepEqual(given, [batch(birch, 1, 1000)]);
    assert.deepEqual(await filled(database), allOnce);
    assert.deepEqual(await isFillDone(database), [true]);
  });

  test(`${engine}: RFC 19 rule 18: a run that lost its lease between two batches fills nothing more`, async (t) => {
    const { database, history } = await many(t, engine);
    // The third batch was read together with the second one, so nothing but the lease stops it.
    const lost = fillingIn(database, columns, async (calls) => {
      if (calls === 2) {
        await askServer(database, "UPDATE sys_migration_lease SET holder = holder + 1");
      }
    });
    assert.deepEqual(await outcomeOf(expand({ database, history, work: lost.work })), ["migration.lost_lease"]);
    assert.deepEqual(lost.given, batches.slice(0, 2));
    assert.deepEqual(await isFillDone(database), [false]);
    await askServer(database, letLeaseEnd);
    const next = fillingIn(database, columns);
    assert.deepEqual(await outcomeOf(expand({ database, history, work: next.work })), namesOf(history).slice(1));
    assert.deepEqual(await filled(database), allOnce);
  });

  test(`${engine}: (S) RFC 19 rule 31: when \`work.fill\` throws, the run stops, shows no value, and the next one goes on`, async (t) => {
    const { database, history } = await many(t, engine);
    const marked = `UPDATE ticket SET subject = '${secret.replace("'", "''")}'`;
    const failing = fillingIn(database, columns, async (calls) => {
      if (calls === 2) {
        // Both servers name the value that is there twice.
        await askServer(database, marked, "CREATE UNIQUE INDEX by_hand ON ticket (workspace_id, subject)");
      }
    });
    const error = await expand({ database, history, work: failing.work }).then(
      () => assert.fail("it went on"),
      (thrown) => thrown,
    );
    assert.equal(error.name, "DatabaseError");
    assert.doesNotMatch(inspect([error, await journalOn(database)], { depth: 9 }), /a secret/);
    assert.deepEqual(failing.given, batches.slice(0, 2));
    assert.deepEqual(await isFillDone(database), [false]);
    // It gave the lease back.
    const next = fillingIn(database, columns);
    assert.deepEqual(await outcomeOf(expand({ database, history, work: next.work })), namesOf(history).slice(1));
    assert.deepEqual(next.given, [batch(birch, 1, 1000)]);
    assert.deepEqual(await filled(database), allOnce);
  });

  test(`${engine}: RFC 19 rule 30: a run that is told to stop ends its batch, begins no other, and gives the lease back`, async (t) => {
    const { database, history } = await many(t, engine);
    const [stop, reason] = [new AbortController(), new Error("told to stop")];
    const { work, given } = fillingIn(database, columns, () => stop.abort(reason));
    await assert.rejects(expand({ database, history, work, signal: stop.signal }), reason);
    assert.deepEqual(given, batches.slice(0, 1));
    const next = fillingIn(database, columns);
    assert.deepEqual(await outcomeOf(expand({ database, history, work: next.work })), namesOf(history).slice(1));
    assert.deepEqual(await filled(database), allOnce);
  });
}
