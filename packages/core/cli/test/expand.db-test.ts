// `migrate expand` on each server: the real program, as a process of its own (RFC 26 rules 26 to 28 and 48, RFC 19).
import assert from "node:assert/strict";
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
