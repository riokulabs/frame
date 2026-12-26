// RFC 24 rules 53 and 54 on a server: what `data` says of records before a transaction.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Database, stored } from "@unpublished/database";
import { makeRecordStore } from "../../src/run/run.ts";
import { DataError } from "../../src/save/save.ts";
import { access, acme, begun, birch, catalog, idOf, member, model } from "../save/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";

const [open, hidden, deleted, unknown, theirs, kim] = [1, 2, 3, 4, 5, 6].map(idOf) as [
  ...[string, string, string],
  ...[string, string, string],
];
const worker = [member("worker")];
/** They read only the tickets of the team support, and of them only the title and the team. */
const ofSupport = [member("reader-of-support")];
const ticket = (id: string, readers = ofSupport) => ({ collection: "ticket", id, readers });

/** `sent` counts the statements that the store sends. */
async function desk(t: TestContext) {
  const { database, tables } = await databaseFor(t, model);
  const add = (workspace: string, id: string, team: string) =>
    database.transaction(workspace, (session) => begun(session, tables).create({ id, title: "Help", team }));
  await add(acme, open, "support");
  await add(acme, hidden, "sales");
  await add(acme, deleted, "support");
  await add(birch, theirs, "support");
  await database.transaction(acme, async (session) => {
    await begun(session, tables).create({ id: kim, name: "Kim" }, "customer");
    const { build, run } = session;
    await run(build.deleteFrom("ticket").where("workspace_id", "=", acme).where("id", "=", deleted));
    const gone = build.updateTable("sys_record").set({ state: "deleted" });
    await run(gone.where("workspace_id", "=", acme).where("id", "=", deleted));
    const at = stored("datetime", new Date().toISOString());
    const row = { workspace_id: acme, record: deleted, collection: "app.col_ticket", deletion: unknown, at, form: 1 };
    const values = stored("json", { "app.fld_title": "Help", "app.fld_team": "support" });
    await run(build.insertInto("sys_trash").values({ ...row, version: 2, values }));
  });
  const counted = { sent: 0, begun: 0 };
  const read: Database["read"] = (workspace, run) => {
    counted.begun += 1;
    return database.read(workspace, (session) =>
      run({
        ...session,
        rows: (query, shape) => {
          counted.sent += 1;
          return session.rows(query, shape);
        },
      }),
    );
  };
  const { missing, read: readFor } = makeRecordStore({ ...database, read }, { model, tables, access, catalog });
  return { missing, readFor, counted };
}

test(`${engine}: (S) rule 53: a hidden, a deleted and an unknown record, and one of another workspace, look the same`, async (t) => {
  const { missing, counted } = await desk(t);
  const all = [hidden, open, deleted, unknown, theirs, kim].map((id) => ticket(id));
  assert.deepEqual(await missing(acme, all), [0, 2, 3, 4, 5]);
  assert.deepEqual(counted, { sent: 1, begun: 1 });
  for (const id of [hidden, deleted, unknown, theirs, kim]) {
    assert.deepEqual(await missing(acme, [ticket(id)]), [0]);
  }
  // As many statements for each of them, so that nobody can tell them apart by the time either.
  assert.deepEqual(counted, { sent: 6, begun: 6 });
  assert.deepEqual(await missing(birch, [ticket(theirs), ticket(open)]), [1]);
  // A text that is no ID is nobody's either, and spoils nothing for the others.
  assert.deepEqual(await missing(acme, [ticket("no ID"), ticket(open)]), [0]);
  assert.deepEqual(await missing(acme, [ticket("no ID")]), [0]);
});

test(`${engine}: (S) rule 53: each reader has to be allowed, and each record has readers of its own`, async (t) => {
  const { missing, counted } = await desk(t);
  const both = [...worker, ...ofSupport];
  const named = [
    ticket(hidden, worker),
    ticket(hidden, both),
    ticket(open, both),
    { collection: "customer", id: kim, readers: worker },
    { collection: "customer", id: kim, readers: ofSupport },
    ticket(open, []),
    ticket(open, worker),
  ];
  assert.deepEqual(await missing(acme, named), [1, 4, 5]);
  // Tickets for the worker, tickets for both, customers for the worker. For who may read none, nothing is asked.
  assert.deepEqual(counted, { sent: 3, begun: 1 });
});

test(`${engine}: rule 53: a record that is named twice has two places, and for no record nothing is sent`, async (t) => {
  const { missing, counted } = await desk(t);
  assert.deepEqual(await missing(acme, []), []);
  assert.deepEqual(counted, { sent: 0, begun: 0 });
  assert.deepEqual(await missing(acme, [ticket(hidden), ticket(open), ticket(hidden), ticket(open)]), [0, 2]);
  // For an action that restores, only the deleted one is there, and only for whoever may read it.
  const at = new Date().toISOString();
  const inTrash = (id: string, readers = ofSupport) => ({ ...ticket(id, readers), restoredAt: at }) as const;
  const named = [ticket(open), inTrash(deleted), inTrash(open), inTrash(unknown), inTrash(deleted, [])];
  assert.deepEqual(await missing(acme, named), [2, 3, 4]);
});

test(`${engine}: (S) rule 54: a hook reads what each reader may read, and a hidden field throws by its name`, async (t) => {
  const { readFor, counted } = await desk(t);
  const tickets = readFor(acme, [...worker, ...ofSupport], undefined)("ticket");
  const isDenied = (error: unknown) => error instanceof DataError && error.code === "access.field_denied";
  const isMissing = (error: unknown) => error instanceof DataError && error.code === "data.not_found";
  const record = await tickets.get(open);
  assert.deepEqual([record.title, record.team], ["Help", "support"]);
  assert.throws(() => record.secret, isDenied);
  await assert.rejects(tickets.get(open, { select: ["secret"] }), isDenied);
  assert.deepEqual(await tickets.get(open, { select: ["team"] }), { id: open, version: 1, team: "support" });
  assert.equal(counted.begun, 3); // Each by itself.
  for (const id of [hidden, deleted, unknown, theirs]) {
    await assert.rejects(tickets.get(id), isMissing);
  }
  assert.equal((await readFor(birch, ofSupport, undefined)("ticket").get(theirs)).title, "Help");
  assert.throws(() => readFor(acme, worker, undefined)("sys_record"), /There is no such collection/);
  assert.deepEqual(Object.keys(tickets), ["find", "each", "findOne", "exists", "count", "sum", "get", "history"]);
});
