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
const taken = { code: "database.unique" };
const broken = { code: "database.reference" };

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
  test(`${engine}: RFC 45: an address has one user in each realm, and another letter is another address`, async (t) => {
    const { addUser, addresses } = await prepare(t, engine);
    await addUser(one, "ann@example.com");
    await assert.rejects(addUser(two, "ann@example.com"), taken);
    await addUser(two, "ann@example.com", "partner");
    // To make it small is the work of the code. Here nothing hides that it was forgotten.
    const alike = ["Ann@example.com", "ánn@example.com", "ann@example.com "];
    for (const [index, address] of alike.entries()) {
      await addUser(idOf(index + 3), address);
    }
    const all = ["ann@example.com", ...alike].map((address) => `main ${address}`);
    assert.deepEqual(await addresses("sys_user"), [...all, "partner ann@example.com"].toSorted());
  });

  test(`${engine}: RFC 45 rule 8: an address has one link of each kind, and no two links are the same`, async (t) => {
    const { addLink, addresses } = await prepare(t, engine);
    await addLink(1, "ann@example.com");
    await assert.rejects(addLink(2, "ann@example.com"), taken);
    await assert.rejects(addLink(1, "ben@example.com"), taken);
    await addLink(2, "ann@example.com", "other");
    await addLink(3, "ann@example.com", "sign-up", "partner");
    await addLink(4, "ánn@example.com");
    assert.deepEqual(
      await addresses("sys_link"),
      ["main ann@example.com", "main ann@example.com", "main ánn@example.com", "partner ann@example.com"].toSorted(),
    );
  });

  test(`${engine}: RFC 45: a password and a sign-in need a user, who then cannot go`, async (t) => {
    const { ask, write, addUser } = await prepare(t, engine);
    const addPassword = (user: string) => write("sys_user_password", { user_id: user, hash: "scrypt" });
    const addSignIn = (user: string, number: number) =>
      write("sys_sign_in", { hash: digest(number), user_id: user, made_at: at, ends_at: at });
    await assert.rejects(addPassword(nobody), broken);
    await assert.rejects(addSignIn(nobody, 1), broken);
    await addUser(one, "ann@example.com");
    await addUser(two, "ben@example.com");
    await addPassword(one);
    await assert.rejects(addPassword(one), taken);
    await addSignIn(two, 1);
    await addSignIn(two, 2);
    await assert.rejects(addSignIn(one, 2), taken);
    for (const user of [one, two]) {
      await assert.rejects(ask(`DELETE FROM sys_user WHERE id = '${user}'`), broken);
    }
  });

  test(`${engine}: RFC 45: the longest values stay as they are, no column may be empty, and a longer hash is refused`, async (t) => {
    const { ask, write } = await prepare(t, engine);
    const long = (characters: number) => "🎫".repeat(characters);
    const rows = {
      sys_user: { id: one, realm: long(40), address: long(254), made_at: at },
      sys_user_password: { user_id: one, hash: long(500) },
      sys_sign_in: { hash: long(71), user_id: one, made_at: at, ends_at: at },
      sys_link: { realm: long(40), kind: long(20), address: long(254), hash: long(71), ends_at: at },
    };
    for (const [table, row] of Object.entries(rows)) {
      for (const column of Object.keys(row)) {
        await assert.rejects(write(table, { ...row, [column]: null }), { code: "database.failed" }, column);
      }
      await write(table, row);
      const [found] = await ask(`SELECT * FROM ${table}`);
      const read = Object.entries(found ?? {}).map(([name, value]) => [
        name,
        name.endsWith("_at") ? String(value).replace(/\+00$/, "") : value,
      ]);
      assert.deepEqual(Object.fromEntries(read), row, table);
    }
    const signIn = { ...rows.sys_sign_in, hash: long(72) };
    await assert.rejects(write("sys_sign_in", signIn), { code: "database.failed" });
  });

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
