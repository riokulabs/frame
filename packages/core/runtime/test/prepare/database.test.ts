// The migrations, the tables and the address of the database of an app (RFC 20 rules 29 to 34). No server is needed.
import assert from "node:assert/strict";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { inspect } from "node:util";
import { finishMigration, planMigration } from "@unpublished/database";
import { type PreparedApp, prepareApp, readModel } from "@unpublished/runtime";
import { address, appWith, example, migrated, production } from "../support/example-app.ts";

const { "app.config.json": config } = example;
const empty = { "app.config.json": config };
const withSettings = (core: object, files: object = example) =>
  appWith({ ...files, "app.config.json": { ...config, settings: { core } } });

async function prepared(...given: Parameters<typeof prepareApp>): Promise<PreparedApp> {
  const outcome = await prepareApp(...given);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.value;
}
/** Each problem as its code and its places. */
async function problemsOf(...given: Parameters<typeof prepareApp>) {
  const outcome = await prepareApp(...given);
  const textOf = (at: string | { file?: string; place?: string }) =>
    typeof at === "string" ? at : (at.file ?? at.place ?? "");
  return outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, ...where.map(textOf)]);
}
const missing = (name: string) => ["settings.missing", `app.config.json: settings["core"]["${name}"]`];
const noMigration = ["migration.missing", "migrations"];

test("RFC 20 rule 29: an app with a collection needs an engine, a host, a name and an account", async () => {
  const app = await migrated(await appWith(example));
  const four = ["databaseEngine", "databaseHost", "databaseName", "databaseUser"].map(missing);
  assert.deepEqual(await problemsOf(app, production), four);
  assert.deepEqual(await problemsOf(app, { ...address, APP__CORE__DATABASE_HOST: undefined }), [
    missing("databaseHost"),
  ]);
});

test("RFC 20 rule 30: an app without a collection has no database, whatever its settings say", async () => {
  for (const [app, environment] of [
    [await appWith(empty), production],
    [await appWith(empty), address],
    [await withSettings({ databaseHost: "/var/run/db", databasePort: 5432 }, empty), production],
  ] as const) {
    for (const outside of [true, false]) {
      const { database, notChecked, history } = await prepared(app, environment, { outside });
      assert.deepEqual([database, notChecked, history], [undefined, [], { finished: [] }]);
    }
  }
  // They are checked all the same.
  assert.deepEqual(await problemsOf(await withSettings({ databasePort: 0 }, empty), production), [
    ["settings.invalid_value", 'app.config.json: settings["core"]["databasePort"]'],
  ]);
});

test("RFC 20 rule 30: an app whose last collection was removed still needs a migration for that", async () => {
  const app = await migrated(await appWith(example));
  rmSync(join(app, "schema"), { recursive: true });
  for (const outside of [true, false]) {
    assert.deepEqual(await problemsOf(app, production, { outside }), [noMigration]);
  }
});

test("RFC 20 rule 31: with a mistake in the schema, no setting of the database is called missing", async () => {
  const app = await appWith({ ...example, "schema/ticket.json": "[]" });
  assert.deepEqual(await problemsOf(app, production), [["schema.invalid_value", "schema/ticket.json"]]);
});

test("RFC 20 rule 30: without a finished migration an app can be checked, and not started", async () => {
  const app = await appWith(example);
  assert.deepEqual(await problemsOf(app, address), [noMigration]);
  const nothing = { outside: false };
  const { database, notChecked } = await prepared(app, address, nothing);
  assert.deepEqual([database, notChecked], [undefined, ["migrations"]]);

  // One that was only begun is none. A file that cannot be used is a problem as always, and so is what does not fit.
  const { model, packages } = await prepared(app, {}, nothing);
  await planMigration(app, model, packages);
  assert.deepEqual((await prepared(app, {}, nothing)).notChecked, ["migrations"]);
  assert.deepEqual(await problemsOf(app, address), [["migration.unfinished", "migrations/next.json"]]);
  writeFileSync(join(await migrated(app), "schema/note.json"), JSON.stringify(note));
  assert.deepEqual(await problemsOf(app, {}, nothing), [noMigration]);
  assert.deepEqual((await prepared(await migrated(app, "note"), {}, nothing)).notChecked, []);
  const broken = await appWith({ ...example, "migrations/next.json": "{" });
  assert.deepEqual(await problemsOf(broken, {}, nothing), [["migration.invalid_file", "migrations/next.json"]]);
});
const note = {
  ...{ format: 1, id: "col_note", name: "note", plural: "notes", scope: "workspace" },
  fields: [{ id: "fld_text", name: "text", type: "text", personal: false }],
};

test("RFC 26 rule 18: what stands in the files of an app and is wrong is a problem, also with nothing from outside", async () => {
  const nothing = { outside: false };
  const wrong = await withSettings({ databaseEngine: "sqlite", databasePort: 70_000 });
  assert.deepEqual(await problemsOf(wrong, {}, nothing), [
    ["settings.invalid_value", 'app.config.json: settings["core"]["databaseEngine"]'],
    ["settings.invalid_value", 'app.config.json: settings["core"]["databasePort"]'],
  ]);
  const app = await migrated(await appWith(example));
  const [finished = assert.fail("no migration")] = readdirSync(join(app, "migrations")).filter(
    (name) => name !== "next.json",
  );
  writeFileSync(join(app, "migrations", finished), "{");
  const codes = (await problemsOf(app, {}, nothing)).map(([code]) => code);
  assert.deepEqual(codes, ["migration.invalid_file"]);
});

test("RFC 58: only production keeps statements without comparing them, unless the setting says something else", async () => {
  const app = await migrated(await appWith(example));
  const statementsIn = async (environment: object) =>
    (await prepared(app, { ...address, ...environment })).database?.statements;
  const onServer = { ...production, APP__CORE__ENVIRONMENT: "production" };
  assert.equal(await statementsIn(onServer), "kept");
  assert.equal(await statementsIn({}), "compared"); // In development.
  for (const own of ["kept", "compared", "anew"]) {
    assert.equal(await statementsIn({ ...onServer, APP__CORE__DATABASE_STATEMENTS: own }), own);
  }
});

test("RFC 20 rule 34: what the database is opened with, for both engines", async () => {
  const secrets = { DB_PASSWORD: "hunter2", DB_CA: "-----BEGIN CERTIFICATE-----" };
  const all = {
    ...{ databasePort: 6000, databasePassword: "env:DB_PASSWORD", databaseCa: "env:DB_CA", databaseConnections: 3 },
  };
  const [plain, full] = [await migrated(await appWith(example)), await migrated(await withSettings(all))];
  for (const engine of ["postgres", "mariadb"]) {
    // The port of one of the two comes from another place than the word would, so both run in production.
    const onServer = { ...address, ...production, APP__CORE__ENVIRONMENT: undefined };
    const environment = { ...onServer, ...secrets, APP__CORE__DATABASE_ENGINE: engine };
    const where = { engine, host: "db.internal", name: "helpdesk", user: "helpdesk_app" };
    const { database: short } = await prepared(plain, environment);
    const { keyOf, collectionOf, keysOf, ...options } = short ?? assert.fail("no database");
    assert.deepEqual(options, { ...where, max: 10, statements: "kept" });
    const unencrypted = await prepared(plain, { ...environment, APP__CORE__DATABASE_TLS: "false" });
    assert.equal(unencrypted.database?.tls, false);

    const { database } = await prepared(full, environment);
    const { password, tls, port, max } = database ?? assert.fail("no database");
    assert.deepEqual([port, max, password?.reveal()], [6000, 3, secrets.DB_PASSWORD]);
    assert.equal(tls ? tls.ca : undefined, secrets.DB_CA);
    for (const text of [inspect(database, { depth: Number.POSITIVE_INFINITY }), JSON.stringify(database)]) {
      assert.ok(!text.includes("hunter2") && !text.includes("BEGIN"), text);
    }
    // The name that the database gives when a ticket points to no customer.
    assert.deepEqual(keyOf(...foreignKey), {
      collection: { owner: "app", id: "col_ticket" },
      fields: [{ owner: "app", id: "fld_ticket_customer" }],
    });
    assert.equal(keyOf("nobody", "ticket"), undefined);
  }
});
const foreignKey = ["sys_fk_ticket_929f9eae8a", "ticket"] as const;

test("RFC 20 rule 34: a path of a socket is refused as long as the connection has to be encrypted", async () => {
  const path = { databaseHost: "/var/run/postgresql" };
  const refused = [["settings.invalid_value", 'settings["core"]["databaseHost"]']];
  const app = await migrated(await withSettings(path));
  // The host comes from another place than the word would, so the app runs in production.
  const { APP__CORE__DATABASE_HOST: _, APP__CORE__ENVIRONMENT: _e, ...others } = address;
  const rest = { ...others, ...production };
  // Nobody set `databaseTls`, so it is true, and the text has to name it.
  const outcome = await prepareApp(app, rest);
  assert.deepEqual(outcome.ok ? [] : outcome.problems.map(({ message, fix }) => [message, fix]), [
    [
      '"databaseHost" of core is the path of a socket, and a connection over one is never encrypted.',
      'name a host, or set "databaseTls" to false in the same place.',
    ],
  ]);
  assert.deepEqual(await problemsOf(app, rest), refused);
  assert.deepEqual(await problemsOf(app, {}, { outside: false }), refused);
  assert.equal((await prepared(app, { ...rest, APP__CORE__DATABASE_TLS: "false" })).database?.host, path.databaseHost);
  assert.equal((await prepared(app, address)).database?.host, "db.internal"); // The variable wins.
});

test("RFC 26 rule 19: without an engine the tables are made for both, and a problem of both is told once", async () => {
  const files = { ...example, "schema/note.json": { ...note, scope: "global" } };
  const refused = [["database.unsupported_collection", "note: scope"]];
  assert.deepEqual(await problemsOf(await appWith(files), {}, { outside: false }), refused);
  const app = await withSettings({ databaseEngine: "mariadb" }, files);
  assert.deepEqual(await problemsOf(app, {}, { outside: false }), refused);
});

test("a migration from before that made a field unique later stops the app, until the field is not unique any more", async () => {
  const withCode = (unique: boolean) => {
    const code = { id: "fld_code", name: "code", type: "string", unique, personal: false };
    const team = { ...example["schema/sales/team.json"] };
    return { ...example, "schema/sales/team.json": { ...team, fields: [...team.fields, code] } };
  };
  const folder = await migrated(await appWith(example));
  /** Without the command, which refuses it. */
  const finished = async (unique: boolean, slug: string) => {
    const file = join(folder, "schema/sales/team.json");
    writeFileSync(file, JSON.stringify(withCode(unique)["schema/sales/team.json"]));
    const read = await readModel(folder);
    assert.ok(read.ok, JSON.stringify(read));
    assert.ok((await planMigration(folder, read.value.model, read.value.packages)).ok);
    const done = await finishMigration(folder, { slug });
    assert.ok(done.ok, JSON.stringify(done));
    return done.file;
  };
  const file = await finished(true, "unique");
  assert.deepEqual(await problemsOf(folder, address), [["migration.unsupported_change", file]]);
  await finished(false, "loose");
  assert.deepEqual(await problemsOf(folder, address), []);
});
