// `start` on each server: the real program, as a process of its own (RFC 26 rules 1, 2 and 48, RFC 47 rule 1). Nothing here
// sends a signal: the program calls its own listener for it when a test writes to its input.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addressOf, appAfter, engine, line } from "./support/database-app.ts";
import { production, running, start, startOnServer } from "./support/starting.ts";

const waiting = (stderr: string) => ({ code: 0, stdout: "", stderr });

test("RFC 26 rule 1: it starts the app, never asks for the password for migrations, and a stop is no failure", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const migration = {
    APP__CORE__DATABASE_MIGRATION_USER: "owner",
    APP__CORE__DATABASE_MIGRATION_PASSWORD: "env:NOWHERE",
  };
  assert.deepEqual(await startOnServer(app, { ...addressOf(name), ...migration }), running);
});

const unavailable = (reason = "") =>
  waiting(`waiting database.unavailable
  The database cannot be used now, so no plugin was started.${reason}
  Where: settings["core"]
  Fix: check that it runs, and that "databaseHost", "databasePort", "databaseName", "databaseUser", "databasePassword" and "databaseTls" are right.
`);

test("(S) RFC 26 rule 1: without the database it waits, and nothing says the account or the password", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  const variables = { ...production, ...addressOf(name) };
  const refused = ` The reason has the code ${{ postgres: "28P01", mariadb: "1045" }[engine]}.`;
  assert.deepEqual(
    await start(app, { ...variables, DB_PASSWORD: "geheim-1" }),
    unavailable(refused),
    "a wrong password",
  );
  assert.deepEqual(await start(app, { ...variables, APP__CORE__DATABASE_PORT: "1" }), unavailable(), "no server");
  const { port: cut } = await line(t, (_, close) => close());
  assert.deepEqual(await start(app, { ...variables, ...addressOf(name, cut) }), unavailable(), "a lost connection");
});
