// `migrate expand` on each server: the real program, as a process of its own (RFC 26 rules 26 to 28 and 48, RFC 19).
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { program } from "../src/program.ts";
import { addressOf, appAfter, engine, line, otherNumber } from "./support/database-app.ts";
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

test("RFC 26 rule 49: with --json it is one object, and no code of a plugin runs", async (t) => {
  const { app, name, file } = await appAfter(t, "resolve", "migrate");
  writeFileSync(join(app, "node_modules/survey/index.js"), 'console.log("loaded"); throw new Error("loaded");');
  const { stdout, ...rest } = await expand(app, addressOf(name), "--json");
  assert.deepEqual(rest, { status: 0, stderr: "" });
  assert.deepEqual(JSON.parse(stdout), { ok: true, result: { done: [file], production: true }, problems: [] });
});

/** The settings of the database as a file `.env`. */
const envFile = (variables: Readonly<Record<string, string>>) =>
  Object.entries({ ...variables, APP__CORE__ENVIRONMENT: "development" })
    .map(([name, value]) => `${name}=${value}\n`)
    .join("");

test("RFC 26 rule 27: the word in .env does not speak of a host in a variable, and that host is the one it uses", async (t) => {
  const { app, name, file } = await appAfter(t, "resolve", "migrate");
  const { APP__CORE__DATABASE_HOST: real = "", ...others } = addressOf(name);
  writeFileSync(join(app, ".env"), envFile({ ...others, APP__CORE__DATABASE_HOST: "nowhere.invalid" }));
  const variables = { APP__CORE__DATABASE_HOST: real, APP__CORE__DATABASE_TLS: "false" };
  assert.deepEqual(await expand(app, variables), done(file));
  writeFileSync(join(app, ".env"), envFile(addressOf(name)));
  assert.deepEqual(await expand(app, {}), { ...nothing, stdout: nothing.stdout.replace(onlyProduction, "") });
});

test("RFC 26 rule 48: the account for migrations runs it, and the account of the app is the one that gets rights", async (t) => {
  const { app, name, file } = await appAfter(t, "resolve", "migrate");
  const {
    APP__CORE__DATABASE_USER: owner = "",
    APP__CORE__DATABASE_PASSWORD: password = "",
    ...others
  } = addressOf(name);
  const variables = {
    ...{ ...others, APP__CORE__DATABASE_MIGRATION_USER: owner, APP__CORE__DATABASE_MIGRATION_PASSWORD: password },
    // Nobody needs this password, so nobody looks for it.
    APP__CORE__DATABASE_PASSWORD: "env:NOWHERE",
  };
  const refusal = {
    postgres: "The account of the app is not there.",
    mariadb: "The account of the app could not get its rights.\n  Where: table sys_migration",
  }[engine];
  assert.deepEqual(
    await expand(app, { ...variables, APP__CORE__DATABASE_USER: "nobody_has_this" }),
    failed(`error migration.not_allowed
  ${refusal}
  Fix: Name an account that is there, and run with one that may give it rights.
`),
  );
  assert.deepEqual(await expand(app, { ...variables, APP__CORE__DATABASE_USER: owner }), done(file));
});

test("(S) RFC 19 rule 52: on MariaDB the same name at another host is another account, and that one gets the rights", async (t) => {
  const { app, name, file } = await appAfter(t, "resolve", "migrate");
  const outcomes = {
    postgres: done(file), // It has no hosts, so the setting says nothing there.
    mariadb: failed(`error migration.not_allowed
  The account of the app could not get its rights.
  Where: table sys_migration
  Fix: Name an account that is there, and run with one that may give it rights.
`),
  };
  // Nobody has the name of the account that runs this at that host.
  const variables = { ...addressOf(name), APP__CORE__DATABASE_APP_HOST: "192.0.2.1" };
  assert.deepEqual(await expand(app, variables), outcomes[engine]);
});

test("(S) RFC 26 rule 48: without the account of the app it says so, and takes none from the shell", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate");
  const { APP__CORE__DATABASE_USER: owner = "", DB_PASSWORD: password = "", ...others } = addressOf(name);
  const shell = { PGUSER: owner, PGPASSWORD: password };
  const { status, stdout, stderr } = await expand(
    app,
    { ...others, ...shell, DB_PASSWORD: password, APP__CORE__DATABASE_MIGRATION_USER: owner },
    "--json",
  );
  const { result, problems } = JSON.parse(stdout);
  assert.deepEqual([status, stderr, result], [1, "", null]);
  assert.deepEqual(
    problems.map(({ code, where }: { code: string; where: string[] }) => [code, ...where]),
    [["settings.missing", 'app.config.json: settings["core"]["databaseUser"]']],
  );
});

const unavailable = (account: "database" | "databaseMigration", reason = "") =>
  failed(`error database.unavailable
  The database cannot be used now.${reason}
  Where: settings["core"]
  Fix: check that it runs, and that "databaseHost", "databasePort", "databaseName", "${account}User", "${account}Password" and "databaseTls" are right. Then run this again: it goes on where it stopped.
`);

test("(S) RFC 26 rule 15: without the database it says what to look at, and neither the account nor a password", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate");
  const variables = addressOf(name);
  const refused = ` The reason has the code ${{ postgres: "28P01", mariadb: "1045" }[engine]}.`;
  const wrong = { ...variables, DB_PASSWORD: "geheim-1" };
  assert.deepEqual(await expand(app, wrong), unavailable("database", refused), "a wrong password");
  const ofOwner = {
    APP__CORE__DATABASE_MIGRATION_USER: variables["APP__CORE__DATABASE_USER"] ?? "",
    ...{ APP__CORE__DATABASE_MIGRATION_PASSWORD: "env:OTHER", OTHER: "geheim-2" },
  };
  assert.deepEqual(
    await expand(app, { ...variables, ...ofOwner }),
    unavailable("databaseMigration", refused),
    "a wrong password for migrations",
  );
  const { port } = await line(t, (_, cut) => cut());
  assert.deepEqual(await expand(app, addressOf(name, port)), unavailable("database"), "a lost connection");
  assert.deepEqual(await expand(app, addressOf(name, 1)), unavailable("database"), "no server");
});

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

test("RFC 26 rule 1: too early, it says which command comes next, and asks no database", async (t) => {
  const { app } = await appAfter(t, "resolve");
  assert.deepEqual(
    await expand(app, {}),
    failed(`error migration.missing
  The schema of the app differs from its last finished migration.
  Where: migrations
  Fix: Plan a migration and finish it. The command: "${program} migrate plan".
`),
  );
  assert.equal((await runBeside(app, ["migrate", "plan"])).status, 0);
  assert.deepEqual(
    await expand(app, {}),
    failed(`error migration.unfinished
  The migration next.json is not finished.
  Where: migrations/next.json
  Fix: Finish it, or remove it if nothing changed. The command: "${program} migrate finish".
`),
  );
});

test("RFC 20 rule 30: an app without a migration needs no database", async (t) => {
  const { app } = await appAfter(t, "resolve");
  rmSync(join(app, "schema"), { recursive: true });
  const stdout = "The app has no migration, so no database was asked.\n";
  assert.deepEqual(await expand(app, {}), { status: 0, stdout, stderr: "" });
});

test("a program between it and the database is said before anything is changed, and it goes on", async (t) => {
  const { app, name, file } = await appAfter(t, "resolve", "migrate");
  const { port } = await line(t, undefined, otherNumber);
  const { stdout, stderr, status } = await expand(app, addressOf(name, port));
  assert.deepEqual({ status, stdout }, { status: 0, stdout: done(file).stdout });
  assert.equal(
    stderr,
    "warning migration.shared_connection\n" +
      "  A program such as PgBouncer stands between this command and the database. If it shares connections, a migration must " +
      "not go through it. Its settings, such as how long it waits for a table, can get lost there, and stay on a connection " +
      'that others get.\n  Where: settings["core"]\n' +
      "  Fix: give databaseHost and databasePort of PostgreSQL or MariaDB itself for this command. The app can stay as it is.\n",
  );
  const { stdout: json, stderr: silent } = await expand(app, addressOf(name, port), "--json");
  assert.equal(silent, "");
  assert.deepEqual(JSON.parse(json).result, { done: [], production: true, programBetween: true });
});
