import assert from "node:assert/strict";
import { test } from "node:test";
import { directoryTables } from "../../src/tables/system.ts";
import { createStatements } from "../../src/tables/tables.ts";
import { engines } from "../support/empty-database.ts";
import { idOf, makeDesk } from "../support/tables.ts";

for (const engine of engines) {
  test(`${engine}: RFC 35 rule 4: two names that differ at all are two workspaces, and the same one is refused`, async (t) => {
    const { ask, create, write } = await makeDesk(t, engine);
    await create();
    const add = (number: number, name: string) =>
      write("sys_directory", {
        ...{ id: idOf(number), name, state: "active", epoch: 1, created_at: "2026-12-23 10:00:00" },
      });
    const names = ["acme", "Acme", "acmé", "acme ", "a".repeat(63)];
    for (const [index, name] of names.entries()) {
      await add(index + 1, name);
    }
    for (const [index, name] of names.entries()) {
      await assert.rejects(add(index + 50, name), { code: "database.unique" }, name);
      const found = await ask(`SELECT name FROM sys_directory WHERE name = '${name}'`);
      assert.deepEqual(found, [{ name }]);
    }
  });

  test(`${engine}: RFC 35 rule 36: a control database holds its own name and that of the shared one, once`, async (t) => {
    const { ask, write } = await makeDesk(t, engine);
    for (const statement of createStatements(engine, directoryTables(engine))) {
      await ask(statement);
    }
    // The longest name that one of the servers can have.
    const row = { one: 1, directory: "d".repeat(64), shared: "s".repeat(64), move: "moving", mark: "f".repeat(32) };
    await write("sys_directory_home", row);
    assert.deepEqual(await ask("SELECT * FROM sys_directory_home"), [row]);
    await assert.rejects(write("sys_directory_home", row), { code: "database.unique" });
  });
}
