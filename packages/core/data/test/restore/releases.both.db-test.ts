// A record that one release deleted and another one brings back, on the tables that both have.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, defineRole } from "@unpublished/contracts";
import { stored } from "@unpublished/database";
import type { Field, HiddenField } from "@unpublished/schema";
import { DataError } from "../../src/error.ts";
import type { StoredPast } from "../../src/save/save.ts";
import { actingFor, releaseOn } from "../delete/support/acting.ts";
import { link, modelOf, text } from "../delete/support/models.ts";
import { acme, model as desk, idOf, member } from "../save/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";

const code = { ...text("code"), unique: true } as Field;
const price = { ...text("price"), type: "money" } as Field;
/** A field of each type. */
const [each = []] = desk.collections.filter(({ name }) => name === "sample").map(({ fields }) => fields);
const later = [code, price, ...each];
const [model, newer] = [modelOf({ ticket: [text("title")] }), modelOf({ ticket: [text("title"), ...later] })];
/** Those below a ticket go and come with it. */
const ofTree = [text("title"), link("parent", "ticket", "cascade")];
const [tree, newerTree] = [modelOf({ ticket: ofTree }), modelOf({ ticket: [...ofTree, ...later] })];
const moment = "2026-12-24T08:00:00.120Z";
const ofEach = {
  ...{ body: "long", count: 3, large: "9007199254740993", rate: "1.50", share: 0.5, urgent: false, day: "2026-12-24" },
  ...{ clock: "08:00:00", due: moment, fee: { amount: "7.25", currency: "USD" }, shift: { start: moment, end: null } },
  visit: { local: "2026-12-24T08:00:00", zone: "Europe/Berlin" },
};
const rights = ["ticket.read", "ticket.delete", "ticket.restore"].map((right) => allow(right));
const own = { all: defineRole("all", { grants: rights }) };
const all = [member("all")];
const [first, second, third] = [1, 2, 3].map(idOf) as [string, string, string];
const ticket = (id: string, value: string) => ({
  ...{ collection: "ticket", id },
  values: { title: "a", code: value, price: { amount: "5.00", currency: "EUR" }, ...ofEach },
});

test(`${engine}: (S) S-049.3: what an older server deleted comes back whole, but only on a server that knows all of it`, async (t) => {
  const { add, act, restore, rows, others, allTables } = await actingFor(t, { model, newer, own });
  await add(acme, [ticket(first, "Tür")]);
  const before = await rows(acme);
  await act(all, "ticket.delete", (data) => data("ticket").delete(first));
  const deleted = await rows(acme);
  await assert.rejects(
    restore(all, "ticket", first),
    (error) => error instanceof DataError && error.code === "migration.release_too_old",
  );
  assert.deepEqual(await rows(acme), deleted);

  const now = releaseOn({ model: newer, own, database: others, tables: allTables, from: 800_000 });
  const folds = Object.keys(before).filter((name) => name.startsWith("sys_fold"));
  assert.ok(folds.length > 0);
  // Then the newer one deletes and restores it by itself.
  for (const version of [3, 5]) {
    assert.equal(await now.restore(all, "ticket", first), version);
    const after = await rows(acme);
    const numbers = {
      version: after["ticket"]?.[0]?.["version"],
      edit_version: after["ticket"]?.[0]?.["edit_version"],
    };
    assert.deepEqual(after["ticket"], [{ ...before["ticket"]?.[0], ...numbers }]);
    assert.deepEqual(
      folds.map((name) => after[name]),
      folds.map((name) => before[name]),
    );
    await now.act(all, "ticket.delete", (data) => data("ticket").delete(first));
  }
});

test(`${engine}: (S) S-049.3: a value of a disabled plugin goes back into its column, but not if it is taken by now`, async (t) => {
  const { add, act, rows, others, tables, allTables } = await actingFor(t, { model: tree, newer: newerTree, own });
  const hiddenFields = later.map((field): HiddenField => ({ collection: { owner: "app", id: "col_ticket" }, field }));
  const past: StoredPast = {
    finished: [
      { migration: { model: newerTree, hidden: [], changes: [] } },
      { migration: { model: tree, hidden: [], hiddenFields, changes: [] } },
    ],
    tables: allTables,
  };
  const now = releaseOn({ model: tree, own, database: others, tables, past, from: 800_000 });
  await add(acme, [ticket(first, "T1"), ticket(second, "T2")]);
  for (const id of [first, second]) {
    await act(all, "ticket.delete", (data) => data("ticket").delete(id));
  }
  await add(acme, [ticket(third, "T2")]);
  for (const id of [first, second]) {
    assert.equal(await now.restore(all, "ticket", id), 3);
  }
  const found = (await rows(acme))["ticket"] ?? [];
  assert.deepEqual(
    found.map((row) => [row["id"], row["code"], Number(row["price_amount"])]),
    [
      [first, "T1", 5],
      [second, null, 5],
      [third, "T2", 5],
    ],
  );
  // Of two that come back together, only the one whose value is taken loses it.
  const [top, free, taken, other] = [4, 5, 6, 7].map(idOf) as [string, string, string, string];
  const below = (parent: string, id: string, value: string) => {
    const { values, ...rest } = ticket(id, value);
    return { ...rest, values: { ...values, parent } };
  };
  await add(acme, [ticket(top, "T4"), below(top, free, "T5"), below(top, taken, "T6")]);
  await act(all, "ticket.delete", (data) => data("ticket").delete(top));
  await add(acme, [ticket(other, "T6")]);
  await now.restore(all, "ticket", top);
  assert.deepEqual(
    (await rows(acme))["ticket"]?.slice(3).map((row) => [row["id"], row["parent_id"], row["code"]]),
    [
      [top, null, "T4"],
      [free, top, "T5"],
      [taken, top, null],
      [other, null, "T6"],
    ],
  );
  // Two that were deleted with the same value, before it had to be unique: the first one keeps it, and both come back.
  const [root, one, two] = [8, 9, 10].map(idOf) as [string, string, string];
  await add(acme, [ticket(root, "T8"), below(root, one, "T9"), below(root, two, "T10")]);
  await act(all, "ticket.delete", (data) => data("ticket").delete(root));
  await others.transaction(acme, async ({ build, rows: read, run, workspaceId }) => {
    const query = build.selectFrom("sys_trash").select("columns").where("workspace_id", "=", workspaceId);
    const [kept] = await read(query.where("record", "=", two), { columns: "json" });
    const columns = JSON.parse(JSON.stringify(kept?.columns).replace('"T10"', '"T9"'));
    const change = build.updateTable("sys_trash").set({ columns: stored("json", columns) });
    assert.equal(await run(change.where("workspace_id", "=", workspaceId).where("record", "=", two)), 1);
  });
  await now.restore(all, "ticket", root);
  assert.deepEqual(
    (await rows(acme))["ticket"]?.slice(7).map((row) => [row["id"], row["parent_id"], row["code"]]),
    [
      [root, null, "T8"],
      [one, root, "T9"],
      [two, root, null],
    ],
  );
  // Nobody hears of these fields, also not in the history.
  const entries = ((await rows(acme))["sys_change"] ?? []).filter(({ kind }) => kind === "restore");
  assert.deepEqual(
    entries.map(({ fields: named }) => Object.keys(Object(named))),
    Array(8).fill([]),
  );
});

/** The refusal as a whole. */
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => assert.fail("It came back."),
    (error: unknown) =>
      error instanceof DataError ? [error.code, error.message, ...error.fields] : assert.fail(String(error)),
  );
const roleWith = (name: string, ...names: readonly string[]) => ({
  [name]: defineRole(name, { grants: names.map((right) => allow(right)) }),
});

test(`${engine}: (S) S-049.3: a value that a new field brings opens a record only for somebody who may change that field`, async (t) => {
  const audience = { ...text("audience"), default: "everyone" } as Field;
  const release = modelOf({ ticket: [text("title"), audience] });
  const needed = modelOf({ ticket: [text("title"), { ...audience, required: true } as Field] });
  const reads = ["ticket.read", "ticket.restore"];
  const { add, act, rows, others, allTables } = await actingFor(t, { model, newer: release, own });
  const roles = {
    customer: defineRole("customer", {
      grants: [allow("ticket.read", { where: ({ record }) => record.audience.eq("everyone") })],
    }),
    ...roleWith("restorer", ...reads),
    ...roleWith("lead", ...reads, "ticket.update"),
  };
  for (const id of [first, second]) {
    await add(acme, [{ collection: "ticket", id, values: { title: "a", audience: null } }]);
    await act(all, "ticket.delete", (data) => data("ticket").delete(id));
  }
  const deleted = await rows(acme);
  const place = { own: roles, database: others, tables: allTables };
  const of = { collection: { owner: "app", id: "col_ticket" }, field: { owner: "app", id: "fld_audience" } };
  const fill = { ...of, change: "require", to: true, fill: "everyone" };
  const changes = [fill as unknown as StoredPast["finished"][number]["migration"]["changes"][number]];
  const past = { finished: [{ migration: { model: needed, hidden: [], changes } }], tables: allTables };
  // From its default, and from what the migration gave to all others.
  const releases = [
    [first, releaseOn({ ...place, model: release, from: 800_000 })],
    [second, releaseOn({ ...place, model: needed, past, from: 900_000 })],
  ] as const;
  for (const [id, now] of releases) {
    assert.deepEqual(await refusal(now.restore([member("restorer")], "ticket", id)), [
      "access.denied",
      "Rights depend on a field of ticket that comes back with another value. This needs the right to read all of ticket and to change this field.",
      "audience",
    ]);
  }
  assert.deepEqual(await rows(acme), deleted);
  for (const [id, now] of releases) {
    assert.equal(await now.restore([member("lead")], "ticket", id), 3);
  }
  assert.deepEqual(
    (await rows(acme))["ticket"]?.map((row) => row["audience"]),
    ["everyone", "everyone"],
  );
});

test(`${engine}: (S) S-049.3: what comes along is asked for by what lies in the trash, also if onDelete has changed`, async (t) => {
  const release = (task: "cascade" | "unlink", note: "unlink" | "restrict") =>
    modelOf({
      project: [text("name")],
      task: [text("title"), link("project", "project", task)],
      note: [text("title"), link("project", "project", note)],
    });
  const [before, after] = [release("cascade", "unlink"), release("unlink", "restrict")];
  const each = before.collections.flatMap(({ name }) => ["read", "update", "delete"].map((verb) => `${name}.${verb}`));
  const { add, act, rows, others, allTables } = await actingFor(t, {
    ...{ model: before, newer: after, own: roleWith("all", ...each) },
  });
  const restores = ["project.read", "project.restore"];
  const roles = {
    // So the project of a note decides who may read it.
    partner: defineRole("partner", {
      grants: [allow("note.read", { where: ({ record }) => record.project.name.eq("Open") })],
    }),
    ...roleWith("restorer", ...restores),
    ...roleWith("with-tasks", ...restores, "task.restore"),
    ...roleWith("lead", ...restores, "task.restore", "note.read", "note.update"),
  };
  await add(acme, [
    { collection: "project", id: first, values: { name: "Open" } },
    { collection: "task", id: second, values: { title: "a", project: first } },
    { collection: "note", id: third, values: { title: "a", project: first } },
  ]);
  await act(all, "project.delete", (data) => data("project").delete(first));
  const deleted = await rows(acme);
  const now = releaseOn({ model: after, own: roles, database: others, tables: allTables, from: 800_000 });
  for (const [who, message] of [
    ["restorer", "This can restore records of task too, and you may not restore these."],
    ["with-tasks", "Rights depend on note.project. This needs the right to read all of note and to change this field."],
  ] as const) {
    assert.deepEqual(await refusal(now.restore([member(who)], "project", first)), ["access.denied", message]);
    assert.deepEqual(await rows(acme), deleted);
  }
  // A task that only a newer release can read: whoever may restore no tasks hears nothing of it.
  const setForm = (form: number) =>
    others.transaction(acme, ({ build, run }) =>
      run(build.updateTable("sys_trash").set({ form }).where("workspace_id", "=", acme).where("record", "=", second)),
    );
  await setForm(2);
  const [code, message] = await refusal(now.restore([member("restorer")], "project", first));
  assert.deepEqual(
    [code, message],
    ["access.denied", "This can restore records of task too, and you may not restore these."],
  );
  assert.equal((await refusal(now.restore([member("lead")], "project", first)))[0], "migration.release_too_old");
  await setForm(1);
  assert.equal(await now.restore([member("lead")], "project", first), 3);
  const { task = [], note = [] } = await rows(acme);
  assert.deepEqual(
    [...task, ...note].map((row) => [row["id"], row["project_id"]]),
    [
      [second, first],
      [third, first],
    ],
  );
});

test(`${engine}: S-088.1: what the run has noted of a value that code worked out comes back while its column is there`, async (t) => {
  const { database, tables, send } = await databaseFor(t, model);
  const { act, restore } = releaseOn({ model, own, database, tables, from: 700_000 });
  await send(`ALTER TABLE ticket ADD COLUMN sys_by_code_ ${engine === "postgres" ? "jsonb" : "json"}`);
  await send(
    `INSERT INTO ticket (workspace_id, id, version, edit_version, created_at, updated_at, title)
      VALUES ('${acme}', '${first}', 1, 1, '2026-12-24', '2026-12-24', 'worked out')`,
  );
  await send(
    `INSERT INTO sys_record (workspace_id, id, collection, state) VALUES ('${acme}', '${first}', 'app.col_ticket', 'live')`,
  );
  const noted = { "app.fld_title": "salt:digest" };
  const ofTicket = async () => {
    const [row] = await send("SELECT id, title, sys_by_code_ AS noted FROM ticket");
    const text = row?.["noted"];
    return {
      id: String(row?.["id"]),
      title: row?.["title"],
      noted: typeof text === "string" ? JSON.parse(text) : text,
    };
  };
  await send(`UPDATE ticket SET sys_by_code_ = '${JSON.stringify(noted)}'`);
  const { id } = await ofTicket();
  await act(all, "ticket.delete", (data) => data("ticket").delete(id));
  await restore(all, "ticket", id);
  assert.deepEqual(await ofTicket(), { id, title: "worked out", noted });
  // Once the migration is over, the column is gone, and the record comes back all the same.
  await act(all, "ticket.delete", (data) => data("ticket").delete(id));
  await send("ALTER TABLE ticket DROP COLUMN sys_by_code_");
  await restore(all, "ticket", id);
  assert.equal((await send("SELECT title FROM ticket"))[0]?.["title"], "worked out");
});
