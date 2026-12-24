// With which account the database of an app is opened (RFC 26 rule 48). No server is needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type PrepareOptions, prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const passwords = { APP__CORE__DATABASE_PASSWORD: "env:OF_APP", OF_APP: "hunter2", OF_OWNER: "correct horse" };
const owner = { APP__CORE__DATABASE_MIGRATION_USER: "owner" };
const ownerPassword = { APP__CORE__DATABASE_MIGRATION_PASSWORD: "env:OF_OWNER" };
const app = await migrated(await appWith(example));

async function accountWith(environment: Record<string, string>, options?: PrepareOptions) {
  const outcome = await prepareApp(app, { ...address, ...passwords, ...environment }, options);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { database, notFollowed } = outcome.value;
  return [database?.user, database?.password?.reveal(), ...notFollowed];
}

test("(S) RFC 26 rule 48: an app opens the database with its own account, also when there is another one", async () => {
  const place = 'settings["core"]["databaseMigrationPassword"]';
  assert.deepEqual(await accountWith({ ...owner, ...ownerPassword }), ["helpdesk_app", "hunter2", place]);
});

test("(S) RFC 26 rule 48: a migration uses its own account, and that of the app only if it has none", async () => {
  const migration = { forMigrations: true };
  const place = 'settings["core"]["databasePassword"]';
  assert.deepEqual(await accountWith({ ...owner, ...ownerPassword }, migration), ["owner", "correct horse", place]);
  assert.deepEqual(await accountWith({}, migration), ["helpdesk_app", "hunter2"]);
  // The password of the app does not go to the server under another name.
  assert.deepEqual(await accountWith(owner, migration), ["owner", undefined, place]);
  assert.deepEqual(await accountWith(ownerPassword, migration), ["helpdesk_app", "correct horse", place]);
});
