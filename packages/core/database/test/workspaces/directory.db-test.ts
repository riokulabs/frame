import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, connect, createServer } from "node:net";
import { type TestContext, test } from "node:test";
import { type DirectoryRow, openDatabase, openDirectory } from "@unpublished/database";
import type { DatabaseOptions, Engine } from "../../src/connect/connect.ts";
import { directoryTables, jobTables, workspaceTable } from "../../src/tables/system.ts";
import { createStatements } from "../../src/tables/tables.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { proxyTo } from "../support/proxy.ts";
import { times } from "../support/schedules.ts";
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

/** The same server, where `other` is one more name of this database: it is replaced on the way. Both are as long. */
async function renaming(t: TestContext, options: DatabaseOptions, other: string): Promise<DatabaseOptions> {
  const proxy = createServer((client) => {
    const real = connect(Number(options.port), options.host);
    client.on("data", (data) => {
      // With the zero behind the name: at MariaDB a random byte stands right before it, and that can be an "x" as well.
      real.write(Buffer.from(data.toString("latin1").replace(`${other}\0`, `${options.name}\0`), "latin1"));
    });
    real.on("data", (data) => client.write(data));
    client.on("error", () => {}).on("close", () => real.destroy());
    real.on("error", () => {}).on("close", () => client.destroy());
  });
  t.after(() => proxy.close());
  await once(proxy.listen(0, "127.0.0.1"), "listening");
  return { ...options, host: "127.0.0.1", port: (proxy.address() as AddressInfo).port, name: other };
}

for (const engine of engines) {
  test(`${engine}: RFC 35 rule 3: a row comes back as it was added, by its ID and by its name`, async (t) => {
    const { options, directory } = await open(t, engine);
    const rows = [
      rowOf(1, "acme"),
      rowOf(2, "hospital", { database: "frame_hospital", state: "provisioning", epoch: 4_000_000_000 }),
    ];
    const before = Date.now();
    for (const row of rows) {
      assert.equal(await directory.add(row), "added");
      assert.deepEqual(await directory.find({ id: row.id }), row);
      assert.deepEqual(await directory.find({ name: row.name }), row);
    }
    assert.deepEqual(await directory.list(), rows);
    const [made] = await askServer(options, "SELECT min(created_at) AS at FROM sys_directory");
    // Whole seconds, because PostgreSQL leaves zeros at the end out.
    const at = Date.parse(`${String(made?.at).slice(0, 19).replace(" ", "T")}Z`);
    // The clock of the server, which is this computer.
    assert.ok(Math.abs(at - before) < 60_000, String(made?.at));
  });

  test(`${engine}: a workspace lies on the main server, which is an empty value, and another one is not hidden`, async (t) => {
    const { options, directory } = await open(t, engine);
    const rows = [rowOf(1, "acme"), rowOf(2, "hospital", { database: "frame_hospital" })];
    for (const row of rows) {
      assert.equal(await directory.add(row), "added");
    }
    assert.equal(await directory.addOnly({ id: idOf(3), name: "default" }, times), "added");
    assert.deepEqual(await directory.list(), [...rows, rowOf(3, "default")]);
    const saved = () => askServer(options, "SELECT placement FROM sys_directory ORDER BY id");
    assert.deepEqual(await saved(), Array(3).fill({ placement: null }));

    // A newer release has written one. Whoever asks for it hears that it is not here.
    await askServer(options, `UPDATE sys_directory SET placement = 'eu-2' WHERE id = '${idOf(1)}'`);
    assert.deepEqual(await directory.find({ name: "acme" }), rowOf(1, "acme", { placement: "eu-2" }));
  });

  test(`${engine}: RFC 35 rule 11: an ID or a name that nobody has gives nothing`, async (t) => {
    const { directory } = await open(t, engine);
    await directory.add(rowOf(1, "acme"));
    for (const name of ["Acme", "acme ", "acm", "acmé", "%", "", "x' OR '1' = '1"]) {
      assert.equal(await directory.find({ name }), undefined, name);
    }
    assert.equal(await directory.find({ id: idOf(2) }), undefined);
  });

  test(`${engine}: RFC 35 rule 11: only the workspace that is named becomes active`, async (t) => {
    const { directory } = await open(t, engine);
    const [first, second] = [
      rowOf(1, "acme", { state: "provisioning", epoch: 3 }),
      rowOf(2, "birch", { state: "provisioning" }),
    ];
    await directory.add(first);
    await directory.add(second);
    await directory.activate(first.id);
    assert.deepEqual(await directory.list(), [{ ...first, state: "active" }, second]);
    await directory.activate(first.id);
    await assert.rejects(directory.activate(idOf(9)), TypeError);
    assert.deepEqual(await directory.list(), [{ ...first, state: "active" }, second]);
  });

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

  test(`${engine}: RFC 35 rule 3: an ID that is taken by another name is an error, and not "there"`, async (t) => {
    const { directory } = await open(t, engine);
    await directory.add(rowOf(1, "acme"));
    await assert.rejects(directory.add(rowOf(1, "birch")), { code: "database.unique" });
    assert.deepEqual(await directory.list(), [rowOf(1, "acme")]);
  });

  test(`${engine}: RFC 35 rule 3: an add that is cut off before it is saved leaves no row`, async (t) => {
    const { options, directory, opened } = await open(t, engine);
    const proxy = await proxyTo(t, options);
    const away = await opened(proxy.options);
    proxy.plan({ at: /INSERT/, does: "cut" });
    await assert.rejects(away.add(rowOf(1, "acme")), { code: "database.unavailable" });
    assert.deepEqual(await directory.list(), []);
    proxy.plan(undefined);
    assert.equal(await away.add(rowOf(1, "acme")), "added");
    assert.deepEqual(await directory.list(), [rowOf(1, "acme")]);
  });

  test(`${engine}: RFC 35 rules 6 and 15: the only workspace comes with its local row, or neither comes`, async (t) => {
    const { options, directory, opened } = await open(t, engine);
    const both = async () => ({
      list: await directory.list(),
      local: (await askServer(options, "SELECT workspace_id, state, epoch, home FROM sys_workspace")).map((row) => ({
        ...{ ...row, epoch: Number(row.epoch) },
      })),
    });
    const neither = { list: [], local: [] };
    const made = {
      list: [rowOf(1, "default")],
      local: [{ workspace_id: idOf(1), state: "active", epoch: 1, home: null }],
    };
    const proxy = await proxyTo(t, options);
    for (const at of [/INSERT INTO sys_directory/, /SELECT workspace_id FROM/, /INSERT INTO sys_workspace/]) {
      const away = await opened(proxy.options);
      proxy.plan({ at, does: "cut" });
      await assert.rejects(away.addOnly({ id: idOf(1), name: "default" }, times), { code: "database.unavailable" });
      assert.deepEqual(await both(), neither, String(at));
      proxy.plan(undefined);
    }
    // Only whoever asks does not know that it was saved.
    const unsure = await opened(proxy.options);
    proxy.plan({ at: /COMMIT(?!TED)/, does: "cut" });
    await assert.rejects(unsure.addOnly({ id: idOf(1), name: "default" }, times), { name: "DatabaseError" });
    proxy.plan(undefined);
    assert.deepEqual(await both(), made);
    assert.equal(await unsure.addOnly({ id: idOf(2), name: "default" }, times), "there");
    assert.deepEqual(await both(), made);
  });

  test(`${engine}: RFC 35 rule 10: with local rows and no such name in the list, nothing is added`, async (t) => {
    const { options, directory } = await open(t, engine);
    await askServer(
      options,
      `INSERT INTO sys_workspace (workspace_id, state, epoch) VALUES ('${idOf(7)}', 'active', 1)`,
    );
    assert.equal(await directory.addOnly({ id: idOf(1), name: "default" }, times), "elsewhere");
    assert.deepEqual(await directory.list(), []);
    const local = await askServer(options, "SELECT workspace_id FROM sys_workspace");
    assert.deepEqual(local, [{ workspace_id: idOf(7) }]);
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

  test(`${engine}: RFC 35 rule 34: the home is the name that the server gives, also when the settings have another`, async (t) => {
    const { options, directory, opened } = await open(t, engine);
    assert.equal(directory.home, options.name);
    const other = "x".repeat(options.name.length);
    const renamed = await renaming(t, options, other);
    assert.equal((await opened(renamed)).home, options.name);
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

  test(`${engine}: RFC 35 rule 13: a list that cannot be reached says so, and works again afterwards`, async (t) => {
    const { options, opened } = await open(t, engine);
    const proxy = await proxyTo(t, options);
    const directory = await opened(proxy.options);
    proxy.plan({ at: /sys_directory/, does: "cut" });
    await assert.rejects(directory.find({ name: "acme" }), { code: "database.unavailable" });
    proxy.plan(undefined);
    assert.equal(await directory.find({ name: "acme" }), undefined);
  });
}
