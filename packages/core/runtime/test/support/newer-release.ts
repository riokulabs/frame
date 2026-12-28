// A database that a test can change for a newer release, at any time. No other package can write to the real journal.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { makeTestDatabase, openDatabase, readHistory, tablesOf } from "@unpublished/database";
import { readModel } from "@unpublished/runtime";
import { atEnd } from "./at-end.ts";
import { engine, first, setup } from "./watched-server.ts";

const workspace = "019b0000-0000-7000-8000-00000000000a";
const at = "2026-01-01 00:00:00";

/**
 * It has the tables of the app, and its last migration is applied. A session writes only to tables with a workspace, so
 * this journal has one too.
 */
export async function databaseWithJournal(t: TestContext, app: string) {
  const [read, past] = [await readModel(app), await readHistory(app)];
  assert.ok(read.ok && past.ok);
  const made = tablesOf(engine, read.value.model);
  assert.ok(made.ok);
  const customer = made.tables.find(({ name }) => name === "customer");
  const like = (name: string, column: string) => {
    const found = customer?.columns.find((one) => one.name === column);
    assert.ok(found);
    return { name, form: found.form, type: found.type, required: false };
  };
  /** Under the names that a run gives them: an app does not start without them. */
  const keyOf = (table: string, ...columns: string[]) => [{ kind: "pk", name: `${table}_pk`, columns }] as const;
  const columns = [
    like("workspace_id", "workspace_id"),
    // Shorter than a name of the app, or the three would be too long for a key of MariaDB.
    ...["migration", "part", "step", "name"].map((name) => {
      const column = like(name, "name");
      return { ...column, type: column.type.replace(/\(\d+\)/, "(190)") };
    }),
    ...["started_at", "finished_at"].map((name) => like(name, "created_at")),
  ];
  const { name, remove } = await makeTestDatabase({ ...setup, name: first }, [
    ...made.tables.map((table) =>
      table.name === "sys_token_key"
        ? { ...table, columns: [...table.columns, like("workspace_id", "workspace_id")] }
        : table,
    ),
    {
      name: "sys_migration",
      collection: { owner: "core", id: "sys_migration" },
      columns,
      keys: keyOf("sys_migration", "migration", "part", "step"),
    },
    {
      ...{ name: "sys_migration_lease", collection: { owner: "core", id: "sys_migration_lease" } },
      columns: [like("id", "version"), like("holder", "version"), like("expires_at", "created_at")],
      keys: keyOf("sys_migration_lease", "id"),
    },
    {
      ...{ name: "sys_form", collection: { owner: "core", id: "sys_form" }, keys: keyOf("sys_form", "one") },
      columns: [
        like("workspace_id", "workspace_id"),
        ...["one", "begun", "expanded", "oldest", "filled"].map((name) => like(name, "version")),
      ],
    },
    {
      ...{ name: "sys_process", collection: { owner: "core", id: "sys_process" } },
      columns: [
        like("id", "id"),
        ...["migration", "release", "role", "name", "plan"].map((name) => like(name, "name")),
        ...["form", "connections"].map((name) => like(name, "version")),
        ...["seen_at", "started_at", "settled_at"].map((name) => like(name, "created_at")),
      ],
      keys: keyOf("sys_process", "id"),
    },
  ]);
  atEnd(t, remove);
  const insert = async (table: string, row: Readonly<Record<string, unknown>>) => {
    const database = await openDatabase({ ...setup, name });
    await database
      .transaction(workspace, (session) =>
        session.run(session.build.insertInto(table).values({ workspace_id: workspace, ...row })),
      )
      .finally(() => database.close());
  };
  const line = { step: "end", started_at: at, finished_at: at };
  const own = { migration: past.history.finished[0]?.migration.hash, part: "expand", name: "20260101000000-first" };
  const newer = { migration: "sha256:newer", part: "contract", name: "20270101000000-newer" };
  await insert("sys_token_key", { id: workspace, key: Buffer.alloc(32, 7).toString("base64url"), made_at: at });
  await insert("sys_form", { one: 1, begun: 1, expanded: 1, oldest: 1, filled: 1 });
  await insert("sys_migration", { ...line, ...own });
  return { name, contractNewer: () => insert("sys_migration", { ...line, ...newer }) };
}
