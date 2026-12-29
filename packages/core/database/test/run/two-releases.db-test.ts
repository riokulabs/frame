// RFC 19 rules 4 to 7: after expanding, the release before and the new one write in turn.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field, Ref } from "@unpublished/schema";
import { openPool } from "../../src/connect/connect.ts";
import { expand } from "../../src/run/run.ts";
import { foldTableName } from "../../src/tables/tables.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf, namesOf, outcomeOf } from "../support/history.ts";
import { proxyTo } from "../support/proxy.ts";
import { recordsOf } from "../support/records.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";
import {
  numbersOf,
  savedWhileContractWaits,
  startsToWait,
  twoForms,
  until,
  watchedContract,
  withoutSnapshotIsolation,
} from "../support/two-forms.ts";

const loose = { required: false, unique: false } as const;
const link = (id: string, name: string, target: Ref): Field => ({
  ...{ ...app(id), name, type: "relation", target, global: false, onDelete: "restrict", ...loose },
});
const text = (id: string, name: string, rest = {}): Field => ({
  ...{ ...app(id), name, type: "string", max: 100, ...loose },
  ...rest,
});
const flag = (value: string): Field => ({
  ...{ ...app("fld_flag"), name: "flag", type: "enum", options: ["low", "high"], default: value },
  ...{ required: true, unique: false },
});
const team = realCollection(app("col_team"), "team", []);
const subject = text("fld_subject", "subject", { required: true });
const before = [
  team,
  realCollection(app("col_ticket"), "ticket", [
    ...[subject, flag("low"), text("fld_memo", "memo", { required: true })],
    ...[text("fld_code", "code", { unique: true, default: "none" }), link("fld_group", "group", app("col_team"))],
  ]),
  realCollection(app("col_note"), "note", [link("fld_ticket", "ticket", app("col_ticket"))]),
];
const after = [
  team,
  realCollection(app("col_ticket"), "ticket", [subject, flag("high"), link("fld_owner", "owner", app("col_team"))]),
];
const removal = (id: string, field?: string) => ({
  ...{ collection: app(id), ...(field === undefined ? {} : { field: app(field) }), change: "remove" as const },
});
const confirm = [
  ...[removal("col_ticket", "fld_memo"), removal("col_ticket", "fld_code"), removal("col_ticket", "fld_group")],
  removal("col_note"),
];

for (const engine of engines) {
  test(`${engine}: RFC 19 rules 4 to 7: the old and the new release write in turn after expanding`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, [before, {}], [after, {}, { confirm }]);
    const [first] = history.finished;
    assert.ok(first);
    assert.deepEqual(await outcomeOf(expand({ database, history: { finished: [first] } })), [first.name]);
    const { add, change, remove, all } = recordsOf(database);
    for (const number of [1, 2]) {
      await add("team", acme, number);
    }
    const old = { memo: "m", group_id: idOf(1), subject: "old" };
    await add("ticket", acme, 1, { ...old, code: "a" });
    await add("note", acme, 1, { ticket_id: idOf(1) });

    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));

    // The new release knows neither `memo` nor `code`. Two of its records have no code, and so not the same one.
    const fresh = { subject: "new", owner_id: idOf(2) };
    await add("ticket", acme, 2, fresh);
    await add("ticket", acme, 3, { ...old, code: "b", flag: "low" });
    await add("ticket", acme, 4, fresh);
    await add("ticket", birch, 1, { subject: "old", memo: "m", code: "a", flag: "low" });
    // Each changes a record of the other one.
    await change("ticket", acme, 2, { memo: "from the old one", code: "c" });
    await change("ticket", acme, 1, { subject: "from the new one", owner_id: idOf(2) });
    await add("note", acme, 2, { ticket_id: idOf(3) });
    // The new release deletes what only fields and collections point to that it does not know.
    await change("ticket", acme, 3, { group_id: idOf(1) });
    await remove("team", acme, 1);
    await remove("ticket", acme, 3);
    // What both know still holds, and so does what is new.
    await assert.rejects(add("ticket", acme, 5, { ...old, code: "a" }), { code: "database.unique" });
    await assert.rejects(add("ticket", acme, 5, { ...fresh, owner_id: idOf(1) }), { code: "database.reference" });

    await assert.rejects(remove("team", acme, 2), { code: "database.reference" });

    const seen = (await all("ticket")).map((row) => [
      ...[row.workspace_id, row.id, row.subject, row.flag, row.memo, row.code, row.group_id, row.owner_id],
    ]);
    const [one, two] = [idOf(1), idOf(2)];
    assert.deepEqual(seen, [
      [acme, one, "from the new one", "low", "m", "a", one, two],
      [acme, two, "new", "high", "from the old one", "c", null, two],
      [acme, idOf(4), "new", "high", null, null, null, two],
      [birch, one, "old", "low", "m", "a", null, null],
    ]);
    assert.equal((await all("note")).length, 2);
  });

  test(`${engine}: S-012.1 a text gets longer while the release before goes on, and the whole of it is saved`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const ofSubject = (max: number, ...others: Field[]) => [
      realCollection(app("col_ticket"), "ticket", [text("fld_subject", "subject", { max, required: true }), ...others]),
    ];
    // The database has only the first, and the second of the two others makes the text longer.
    const history = await historyOf(
      t,
      [ofSubject(60), {}],
      [ofSubject(200), {}],
      [ofSubject(200, text("fld_memo", "memo")), {}],
    );
    const [first] = history.finished;
    assert.ok(first);
    assert.deepEqual(await outcomeOf(expand({ database, history: { finished: [first] } })), [first.name]);
    const { add, change, all } = recordsOf(database);
    await add("ticket", acme, 1, { subject: "one" });

    const pool = await openPool({ ...database, max: 1 });
    // Before the database goes.
    await using _closing = { [Symbol.asyncDispose]: () => pool.close(AbortSignal.timeout(2000)) };
    /** As the release before does it, on the connection that it has. Gives what stood there. */
    const next = (subject: string) =>
      callsOf(engine, pool).transaction(acme, async ({ build, lockRow, run }) => {
        const found = await lockRow("ticket", idOf(1), {});
        const ofOne = build.updateTable("ticket").set({ subject }).where("workspace_id", "=", acme);
        await run(ofOne.where("id", "=", idOf(1)));
        return found?.others["subject"];
      });
    assert.deepEqual([await next("two"), await next("three")], ["one", "two"]);
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
    assert.deepEqual([await next("four"), await next("five")], ["three", "four"]);

    const long = "\u{1F600}".repeat(200);
    await change("ticket", acme, 1, { subject: long });
    const folds = foldTableName("ticket");
    await askServer(
      database,
      `INSERT INTO ${folds} (workspace_id, id, subject) VALUES ('${acme}', '${idOf(1)}', '${long}')`,
    );
    const saved = [await all("ticket"), await all(folds)].map(([row]) => row?.["subject"] === long);
    assert.deepEqual(saved, [true, true], "in the record, and in its folded form");
  });

  test(`${engine}: S-076.4 an old and a new version of the framework read what the other wrote, no job is lost or done twice, and after contract only the new one runs`, async (t) => {
    const { database, isolated, expand: bring, contract, withoutYes, aDayLater, server } = await twoForms(t, engine);
    const old = await server(1);
    assert.equal(await old.says("add a"), "added");
    await bring();
    const fresh = await server(2);
    assert.deepEqual([old.begins, fresh.begins], ["ready", "ready"]);
    assert.deepEqual([await fresh.says("add b"), await old.says("add c")], ["added", "added"]);
    const three = ["a active", "b active", "c active"];
    assert.deepEqual([await old.says("read"), await fresh.says("read")], [three, three]);

    const jobs = Array.from({ length: 40 }, (_, at) => idOf(at + 1));
    const at = "'2026-01-01 00:00:00'";
    const rows = jobs.map((id) => `('${acme}', '${id}', 'x', 'waiting', ${at}, ${at}, '{}', '{}', 'r', 0, 0, 1)`);
    await askServer(
      database,
      `INSERT INTO sys_job (workspace_id, id, name, state, at, first_due, input, asker, request, try, lost, form) VALUES ${rows.join(", ")}`,
    );
    const taken: string[] = [];
    while (taken.length < jobs.length) {
      const some = (await Promise.all([old.says("take"), fresh.says("take")])).flat();
      assert.ok(some.length > 0, `Only ${taken.length} jobs were found.`);
      taken.push(...some);
    }
    assert.deepEqual(taken.toSorted(), jobs);

    // The old one runs, and it could be started again.
    await aDayLater();
    const before = await tablesOnServer(database);
    const early = await contract();
    assert.equal(early.ok ? "ok" : early.problems[0]?.code, "migration.still_in_use");
    assert.deepEqual([await numbersOf(database), await tablesOnServer(database)], [[2, 2, 1, 1], before]);
    assert.equal(await old.says("stop"), "stopped");
    const again = await server(1);
    assert.deepEqual([again.begins, await again.says("read"), await again.says("stop")], ["ready", three, "stopped"]);

    const unasked = await withoutYes();
    assert.equal(unasked.ok ? "ok" : unasked.problems[0]?.code, "migration.confirm_loss");
    assert.equal(await fresh.says("stop"), "stopped");
    // The row of an old one is saved while contract waits for the list. Whoever runs the server can have turned off what makes MariaDB
    // say that something came in between.
    const older = `INSERT INTO sys_process (id, migration, seen_at) VALUES ('${idOf(99)}', 'x', ${{ postgres: "clock_timestamp()", mariadb: "UTC_TIMESTAMP(3)" }[engine]})`;
    const met = await withoutSnapshotIsolation(database, () => savedWhileContractWaits(database, contract, older));
    assert.equal(met?.ok === false && met.problems[0]?.code, "migration.still_in_use");
    assert.deepEqual(await numbersOf(database), [2, 2, 1, 1]);

    // An old one starts right behind the last look at the processes, and before older versions are shut out. No other server gives a sign
    // meanwhile, so the one that waits is this one.
    const proxy = await proxyTo(t, database);
    proxy.plan({ at: /UPDATE sys_form SET oldest/, does: "delay" });
    const running = contract(proxy.options);
    await until(async () => proxy.kept() > 0, "Nobody was to be shut out.");
    let begins: string | undefined;
    const late = server(1).then((one) => {
      begins = one.begins;
    });
    await until(() => startsToWait(database), "The old server did not wait.");
    proxy.plan(undefined);
    await until(async () => {
      proxy.letGo(); // It keeps back whatever this connection says later, too.
      return begins !== undefined;
    }, "The old server got no answer.");
    await late;
    assert.equal(begins, "migration.release_too_old");
    let outcome: Awaited<typeof running> | undefined;
    void running.then((one) => {
      outcome = one;
    });
    await until(async () => outcome !== undefined, "It waited for a server that is gone.");
    assert.deepEqual(outcome?.ok && outcome.framework?.map(({ form }) => form), [2]);
    assert.equal((await server(1)).begins, "migration.release_too_old");
    const next = await server(2);
    assert.deepEqual([await next.says("add d"), await next.says("read")], ["added", [...three, "d active"]]);
    const left = await askServer(database, "SELECT * FROM sys_trial_member WHERE id = 'd'");
    assert.deepEqual(
      left.map((row) => ({ ...row })),
      [{ id: "d", new_state: "active" }],
    );
    // The company with a database of its own was not contracted, so the older version could still read what is written there.
    assert.deepEqual([await next.says("add e isolated"), await next.says("read isolated")], ["added", ["e active"]]);
    const there = await askServer(isolated, "SELECT * FROM sys_trial_member");
    assert.deepEqual(
      there.map((row) => ({ ...row })),
      [{ id: "e", old_state: "active", old_note: "x", new_state: null }],
    );
  });

  test(`${engine}: S-076.4 a member who is suspended while contract runs stays suspended, for every server and at each step`, async (t) => {
    const { database, expand: bring, contract, aDayLater, server } = await twoForms(t, engine);
    const killed = await server(1);
    for (const member of ["a", "b", "c", "d"]) {
      assert.equal(await killed.says(`add ${member}`), "added");
    }
    await bring();
    // The old version changes what expanding has seen. It is killed, and does not hold anything up.
    assert.equal(await killed.says("set d suspended"), "saved");
    await killed.dies();
    await askServer(database, "UPDATE sys_process SET seen_at = '2026-01-01 00:00:00'");
    await aDayLater();

    const [writer, reader, fresh] = [await server(2), await server(2), await server(2)];
    // Both know the old form, and have locked nothing.
    assert.deepEqual([await writer.says("begin-set a suspended"), await reader.says("begin-read")], ["begun", "begun"]);
    const { running, stillWaits } = await watchedContract(t, { database, contract });
    await until(async () => (await fresh.says("stage")) === "both", "No server began with the new form.");
    // The new form first, and then the old one for the same member.
    assert.equal(await fresh.says("set a away"), "saved");
    assert.equal(await fresh.says("set b suspended"), "saved");
    assert.deepEqual([await stillWaits(), await numbersOf(database)], [true, [2, 2, 2, 1]]);
    assert.equal(await writer.says("save"), "saved");
    assert.deepEqual(await reader.says("go on"), ["a suspended", "b suspended", "c active", "d suspended"]);

    // Once all values are there, one that still writes both holds up the removal of the old column.
    assert.equal(await fresh.says("begin-set c suspended"), "begun");
    await until(async () => (await numbersOf(database))[3] === 2, "The new column was not filled.");
    await until(async () => (await writer.says("stage")) === "new", "No server left the old column.");
    assert.equal(await writer.says("add e"), "added");
    assert.equal(await stillWaits(), true);
    assert.equal(await fresh.says("save"), "saved");
    const outcome = await running;
    assert.ok(outcome.ok, JSON.stringify(outcome));
    const all = ["a suspended", "b suspended", "c suspended", "d suspended", "e active"];
    assert.deepEqual([await writer.says("read"), await reader.says("read")], [all, all]);
  });
}
