// `migrate expand` on each server: the real program, as a process of its own (RFC 26 rules 26 to 28 and 48, RFC 19).
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addressOf, appAfter, line } from "./support/database-app.ts";
import { runBeside } from "./support/program.ts";
import { running, startOnServer } from "./support/starting.ts";

const expand = (app: string, variables: Record<string, string>, ...options: string[]) =>
  runBeside(app, ["migrate", "expand", ...options], variables);
const onlyProduction = "This database counts as production.\n";
const done = (file: string) => ({
  status: 0,
  stdout: `Brought to the database:\n  ${file}\n${onlyProduction}`,
  stderr: "",
});
const nothing = {
  status: 0,
  stdout: `Nothing to do: the database has every finished migration.\n${onlyProduction}`,
  stderr: "",
};
const failed = (stdout: string) => ({ status: 1, stdout, stderr: "" });

test("RFC 26 rule 1: it fills an empty database, so that the app starts, and has nothing to do a second time", async (t) => {
  const { app, name, file } = await appAfter(t, "resolve", "migrate");
  const variables = addressOf(name);
  assert.deepEqual(await expand(app, variables), done(file));
  assert.deepEqual(await startOnServer(app, variables), running);
  assert.deepEqual(await expand(app, variables), nothing);
});

const unavailable = (account: "database" | "databaseMigration", reason = "") =>
  failed(`error database.unavailable
  The database cannot be used now.${reason}
  Where: settings["core"]
  Fix: check that it runs, and that "databaseHost", "databasePort", "databaseName", "${account}User", "${account}Password" and "databaseTls" are right. Then run this again: it goes on where it stopped.
`);

const makesCustomer = /CREATE TABLE .customer\W/u;

test("(S) RFC 26 rule 15: a server that is lost in the middle of a run shows no password", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate");
  let isLost = false; // For good: a run that loses one connection alone opens another one.
  const { port } = await line(t, (sent, cut) => {
    isLost ||= makesCustomer.test(sent);
    if (isLost) {
      cut();
    }
  });
  assert.deepEqual(await expand(app, addressOf(name, port)), unavailable("database"));
  assert.ok(isLost);
});

test("RFC 19 rule 17: of two at once, one runs, and the other says so", async (t) => {
  const { app, name, file } = await appAfter(t, "resolve", "migrate");
  let second: ReturnType<typeof expand> | undefined;
  const { port } = await line(t, async (sent) => {
    if (second === undefined && makesCustomer.test(sent)) {
      second = expand(app, addressOf(name));
      await second;
    }
  });
  assert.deepEqual(await expand(app, addressOf(name, port)), done(file));
  assert.deepEqual(
    await second,
    failed(`error migration.running
  Another run is changing this database.
  Fix: Wait until it has ended. If it was killed, start again after a minute.
`),
  );
});

const several = (name: string) => ({
  ...{ id: `fld_${name}`, name, type: "relation", target: "customer", many: true, personal: false },
  inverse: `${name}Of`,
});
const project = (...fields: readonly object[]) =>
  JSON.stringify({
    ...{ format: 1, id: "col_project", name: "project", plural: "projects", scope: "workspace" },
    fields: [{ id: "fld_title", name: "title", type: "string", personal: false }, ...fields],
  });
const idOf = (last: number) => `019b0000-0000-7000-8000-00000000000${last}`;

test("a second field with several links that loses its server in the middle is finished by the next run, and no link is lost", async (t) => {
  const { app, name, send } = await appAfter(t, "resolve", "migrate");
  const finished = async (slug: string, ...fields: readonly object[]) => {
    writeFileSync(join(app, "schema/project.json"), project(...fields));
    for (const args of [["plan"], ["finish", `--name=${slug}`]]) {
      const { status, stdout } = await runBeside(app, ["migrate", ...args]);
      assert.equal(status, 0, stdout);
    }
  };
  await finished("buyers", several("buyers"));
  const works = async () => {
    const { status, stdout } = await expand(app, addressOf(name));
    assert.equal(status, 0, stdout);
  };
  await works();
  const tables = async () =>
    (
      await send(
        "SELECT table_name AS name FROM information_schema.tables WHERE table_name LIKE 'sys_many_project%' ORDER BY table_name",
      )
    ).map((row) => String(row["name"]));
  const [buyers = ""] = await tables();
  const [workspace, record, target, nobody] = [idOf(1), idOf(2), idOf(3), idOf(4)];
  for (const table of ["project", "customer"]) {
    await send(
      `INSERT INTO ${table} (workspace_id, id, version, edit_version, created_at, updated_at)
        VALUES ('${workspace}', '${table === "project" ? record : target}', 1, 1, '2027-01-01', '2027-01-01')`,
    );
  }
  const link = (table: string, to: string) =>
    send(`INSERT INTO ${table} (workspace_id, record, target) VALUES ('${workspace}', '${record}', '${to}')`);
  await link(buyers, target);

  await finished("sellers", several("buyers"), several("sellers"));
  let isLost = false;
  const { port } = await line(t, (sent, cut) => {
    // The table is there by then, and its foreign keys are not.
    isLost ||= /ALTER TABLE .sys_many_project/u.test(sent);
    if (isLost) {
      cut();
    }
  });
  assert.equal((await expand(app, addressOf(name, port))).status, 1);
  assert.ok(isLost);
  // As if the minute was over for which the lost run keeps others out.
  await send("UPDATE sys_migration_lease SET expires_at = '2020-01-01'");
  await works();

  const sellers = (await tables()).find((table) => table !== buyers) ?? "";
  assert.deepEqual(
    (await send(`SELECT record, target FROM ${buyers}`)).map((row) => ({ ...row })),
    [{ record, target }],
  );
  await link(sellers, target);
  await assert.rejects(link(sellers, nobody));
});
