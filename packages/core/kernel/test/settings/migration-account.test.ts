// The account for migrations beside that of the app (RFC 26 rule 48).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Secret } from "@unpublished/contracts";
import { type LoadOptions, loadApp } from "@unpublished/kernel";
import { development } from "../support/environments.ts";
import { newFolder } from "../support/plugin-folders.ts";
import { noPipes, pipe } from "../support/settings-app.ts";

const ofApp = { databaseUser: "app", databasePassword: "env:APP_PASSWORD" };
const ofOwner = { databaseMigrationUser: "owner", databaseMigrationPassword: "env:OWNER_PASSWORD" };
const both = { ...ofApp, ...ofOwner };
const secrets = { APP_PASSWORD: "hunter2", OWNER_PASSWORD: "correct horse" };
const placeOf = (name: string) => `settings["core"]["${name}"]`;

async function loadedWith(core: object, environment: Record<string, string>, options: LoadOptions = {}) {
  const config = { app: "helpdesk", plugins: [], settings: { core } };
  const outcome = await loadApp(newFolder("app"), { ...development, ...environment }, { config, ...options });
  const passwordOf = (name: string) => (outcome.ok ? outcome.app.core.get<Secret | undefined>(name)?.reveal() : "");
  return {
    outcome,
    notFollowed: outcome.ok ? outcome.notFollowed : undefined,
    passwords: [passwordOf("databasePassword"), passwordOf("databaseMigrationPassword")],
    problems: outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, ...where]),
  };
}

test("(S) RFC 26 rule 48: an app never looks for the password of the account for migrations", async () => {
  const { passwords, notFollowed } = await loadedWith(both, secrets);
  assert.deepEqual([passwords, notFollowed], [["hunter2", undefined], [placeOf("databaseMigrationPassword")]]);
  // It is not there, and the app starts.
  const without = await loadedWith(both, { APP_PASSWORD: "hunter2" });
  assert.deepEqual(without.problems, []);
  // Also when both name the same one.
  const same = await loadedWith({ ...both, databaseMigrationPassword: "env:APP_PASSWORD" }, secrets);
  assert.deepEqual(same.passwords, ["hunter2", undefined]);
});

test("(S) RFC 26 rule 48: a migration with an account of its own never looks for the password of the app", async () => {
  const forMigrations = { forMigrations: true };
  const { problems, passwords, notFollowed } = await loadedWith(
    both,
    { OWNER_PASSWORD: "correct horse" },
    forMigrations,
  );
  assert.deepEqual([problems, passwords], [[], [undefined, "correct horse"]]);
  assert.deepEqual(notFollowed, [placeOf("databasePassword")]);
  assert.deepEqual((await loadedWith(both, { APP_PASSWORD: "hunter2" }, forMigrations)).problems, [
    ["settings.secret_missing", `app.config.json: ${placeOf("databaseMigrationPassword")}`],
  ]);
  // Without one, it uses that of the app.
  const alone = await loadedWith(ofApp, secrets, forMigrations);
  assert.deepEqual([alone.passwords, alone.notFollowed], [["hunter2", undefined], []]);
});

// Whoever opens a pipe that nobody writes into waits for 10 seconds.
test("(S) RFC 26 rule 48: the file with the other password is not even opened", {
  timeout: 5000,
  skip: noPipes,
}, async () => {
  const other = `file:${pipe()}`;
  assert.deepEqual((await loadedWith({ ...both, databaseMigrationPassword: other }, secrets)).problems, []);
  const migration = await loadedWith({ ...both, databasePassword: other }, secrets, { forMigrations: true });
  assert.deepEqual(migration.problems, []);
});

test("(S) RFC 26 rule 18: with nothing from outside, each secret is named as not looked for", async () => {
  const { outcome, passwords, notFollowed } = await loadedWith(both, secrets, { outside: false });
  assert.deepEqual(passwords, [undefined, undefined]);
  assert.deepEqual(notFollowed, [placeOf("databasePassword"), placeOf("databaseMigrationPassword")]);
  assert.ok(!JSON.stringify(outcome.ok && outcome.notFollowed).includes("PASSWORD"));
});

test("(S) RFC 26 rule 48: a password that stands in the configuration is refused, and never shown", async () => {
  for (const options of [{}, { forMigrations: true }, { outside: false }]) {
    const { outcome, problems } = await loadedWith({ databaseMigrationPassword: "correct horse" }, {}, options);
    assert.deepEqual(problems, [
      ["settings.invalid_value", `app.config.json: ${placeOf("databaseMigrationPassword")}`],
    ]);
    assert.ok(!JSON.stringify(outcome).includes("correct horse"));
  }
});

test("RFC 20 rule 28: databaseAppUser is a setting no more", async () => {
  const place = `app.config.json: ${placeOf("databaseAppUser")}`;
  assert.deepEqual((await loadedWith({ databaseAppUser: "app" }, {})).problems, [["settings.unknown", place]]);
});
