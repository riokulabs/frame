import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, connect, createServer } from "node:net";
import { type TestContext, test } from "node:test";
import { type DirectoryRow, openDatabase, openDirectory } from "@unpublished/database";
import type { DatabaseOptions, Engine } from "../../src/connect/connect.ts";
import { directoryTables, jobTables, workspaceTable } from "../../src/tables/system.ts";
import { createStatements } from "../../src/tables/tables.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { acme, idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

async function open(t: TestContext, engine: Engine) {
  const closing: (() => Promise<void>)[] = [];
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => Promise.all(closing.map((close) => close())));
  const options = await emptyDatabase(t, engine);
  // A company comes with its work at fixed times.
  const tables = [...directoryTables(engine), workspaceTable(engine), ...jobTables(engine)];
  await askServer(options, ...createStatements(engine, tables));
  const opened = async (from: DatabaseOptions) => {
    const directory = await openDirectory(from);
    closing.push(directory.close);
    return directory;
  };
  return { options, opened, closing, directory: await opened(options) };
}
const rowOf = (number: number, name: string, rest: Partial<DirectoryRow> = {}): DirectoryRow => ({
  ...{ id: idOf(number), name, state: "active", epoch: 1 },
  ...rest,
});

for (const engine of engines) {
  test(`${engine}: RFC 35 rule 4: of 20 that add one name at once, one adds it and the others hear "there"`, async (t) => {
    const { options, directory, opened } = await open(t, engine);
    const other = await opened(options);
    const rows = Array.from({ length: 20 }, (_, index) => rowOf(index + 1, "acme", { epoch: index }));
    const said = await Promise.all(rows.map((row, index) => (index % 2 === 0 ? directory : other).add(row)));
    assert.deepEqual(said.filter((one) => one === "added").length, 1);
    assert.deepEqual(await directory.list(), [rows[said.indexOf("added")]]);
    // The row that is there stays as it is.
    assert.equal(await directory.add(rowOf(50, "acme", { database: "other", epoch: 99 })), "there");
    assert.deepEqual(await directory.list(), [rows[said.indexOf("added")]]);
  });

  test(`${engine}: RFC 35: a list over several pages gives each workspace once, also while some are added`, async (t) => {
    const { options, directory } = await open(t, engine);
    assert.deepEqual(await directory.list(), []);
    const add = (numbers: readonly number[]) =>
      askServer(
        options,
        `INSERT INTO sys_directory (id, name, state, epoch, created_at) VALUES ${numbers
          .map((number) => `('${idOf(number)}', 'w${number}', 'active', 1, '2026-12-23 10:00:00')`)
          .join(", ")}`,
      );
    // Every second number, so what comes later stands between them. And 2,000 is exactly two pages.
    const even = Array.from({ length: 2000 }, (_, index) => 2 * index + 2);
    await add(even);
    const idsOf = (rows: readonly DirectoryRow[]) => rows.map(({ id }) => id);
    assert.deepEqual(idsOf(await directory.list()), even.map(idOf));

    const listing = Promise.all(Array.from({ length: 5 }, () => directory.list()));
    for (let number = 1; number < 200; number += 2) {
      assert.equal(await directory.add(rowOf(number, `w${number}`)), "added");
    }
    for (const rows of await listing) {
      const ids = idsOf(rows);
      assert.deepEqual(ids, [...new Set(ids)].sort());
      assert.deepEqual(new Set(even.map(idOf)).difference(new Set(ids)), new Set());
    }
    assert.equal((await directory.list()).length, 2100);
  });

  test(`${engine}: (S) RFC 16 rule 52: a session still refuses the list of workspaces`, async (t) => {
    const { options, directory, closing } = await open(t, engine);
    await directory.add(rowOf(1, "acme"));
    const database = await openDatabase(options);
    closing.push(() => database.close());
    await database.transaction(acme, async ({ build, workspaceId, rows, run }) => {
      const list = build.selectFrom("sys_directory").select("id");
      await assert.rejects(async () => rows(list, { id: "id" }), TypeError);
      await assert.rejects(async () => rows(list.where("id", "=", workspaceId), { id: "id" }), TypeError);
      const change = build.updateTable("sys_directory").set({ state: "closed" });
      await assert.rejects(async () => run(change), TypeError);
      await assert.rejects(async () => run(build.deleteFrom("sys_directory")), TypeError);
    });
    // With the condition that ties a table, it is the server that knows no such column.
    const tied = database.read(acme, ({ build, workspaceId, rows }) =>
      rows(build.selectFrom("sys_directory").select("id").where("workspace_id", "=", workspaceId), { id: "id" }),
    );
    await assert.rejects(tied, { code: "database.failed" });
    assert.deepEqual(await directory.list(), [rowOf(1, "acme")]);
  });
}
