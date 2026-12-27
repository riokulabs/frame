// The tables of accounts on both servers (RFC 45).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Engine } from "../../src/connect/connect.ts";
import { checkedStatement } from "../../src/transaction/transaction.ts";
import { engines } from "../support/empty-database.ts";
import { builders, treeOf } from "../support/statements.ts";
import { acme, idOf, makeDesk } from "../support/tables.ts";

const at = "2026-12-23 10:00:00.123";
const digest = (number: number) => `sha256:${String(number).repeat(64)}`;
const [one, two, nobody] = [idOf(1), idOf(2), idOf(9)];

async function prepare(t: TestContext, engine: Engine) {
  const { ask, create, write } = await makeDesk(t, engine);
  await create();
  const addresses = async (table: string) =>
    (await ask(`SELECT realm, address FROM ${table}`)).map(({ realm, address }) => `${realm} ${address}`).toSorted();
  return {
    ...{ ask, write, addresses },
    addUser: (id: string, address: string, realm = "main") => write("sys_user", { id, realm, address, made_at: at }),
    addLink: (number: number, address: string, kind = "sign-up", realm = "main") =>
      write("sys_link", { realm, kind, address, hash: digest(number), ends_at: at }),
  };
}

for (const engine of engines) {
  test(`${engine}: RFC 45 rule 38: no session reads or changes them`, async (t) => {
    const { ask } = await prepare(t, engine);
    // biome-ignore lint/suspicious/noExplicitAny: the builder of the tests does not know these tables
    const build = builders[engine] as any;
    for (const table of ["sys_user", "sys_user_password", "sys_sign_in", "sys_link"]) {
      const sent = (statement: object) => () =>
        checkedStatement({ toOperationNode: () => treeOf(statement as never) } as never, engine, acme);
      assert.throws(sent(build.selectFrom(table).selectAll()), TypeError, table);
      assert.throws(sent(build.deleteFrom(table)), TypeError, table);
      assert.throws(sent(build.updateTable(table).set({ hash: "x" })), TypeError, table);
      assert.throws(sent(build.insertInto(table).values({ hash: "x" })), TypeError, table);
      // Whoever says that it has a workspace hears from the server that there is no such column.
      const { sql, parameters } = sent(build.selectFrom(table).selectAll().where("workspace_id", "=", acme))();
      await assert.rejects(ask(sql, parameters), { code: "database.failed" });
    }
  });
}
