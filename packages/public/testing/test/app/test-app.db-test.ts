// A test opens an app in a database of its own (RFC 33 rules 3, 5, 7 to 9, 13 to 15).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { inspect } from "node:util";
import { type DatabaseOptions, finishMigration, openDatabase, planMigration } from "@unpublished/database";
import { inWords, lockApp } from "@unpublished/kernel";
import { prepareApp, readModel } from "@unpublished/runtime";
import { ActionError, type TestApp, testApp } from "@unpublished/testing";

const text = process.env.TEST_DATABASE ?? assert.fail("Run this test with: node --run test:db");
const server: { engine: "postgres" | "mariadb"; host: string; port: number; user: string } & Record<
  "password" | "database",
  string
> = JSON.parse(text);
const { database: name, password, ...place } = server;
const options: DatabaseOptions = { ...place, name, password: { reveal: () => password }, tls: false };
const packages = join(import.meta.dirname, "../../../..");
const temporary = mkdtempSync(join(tmpdir(), "test-app-"));
after(() => rmSync(temporary, { recursive: true, force: true }));

const setups = join(temporary, "setups.json");
const { engine, host, port, user } = server;
writeFileSync(setups, JSON.stringify([{ engine, host, port, user, password, database: name }]));
process.env.APP_TEST_SETUPS_FILE = setups;

const rental = {
  ...{ format: 1, id: "col_rental", name: "rental", plural: "rentals", scope: "workspace" },
  fields: [
    { id: "fld_name", name: "name", type: "string", required: true, personal: true },
    { id: "fld_due", name: "due", type: "date", required: true, personal: false },
  ],
};
const files = {
  "package.json": { type: "module" },
  "app.config.json": { app: "rentals", plugins: [] },
  "schema/rental.json": rental,
  "actions/overdue.ts": `import { defineAction, flag, text } from "@unpublished/sdk";
    export const check = defineAction("rental.check", { summary: "Says whether a rental is late", risk: "read",
      input: { rental: text({ required: true }) }, output: { late: flag({ required: true }) },
      async run(ctx, { rental }) {
        const { due } = await ctx.data("rental").get(rental);
        return { late: due < ctx.now.slice(0, 10) };
      } });
    export const fail = defineAction("rental.fail", { summary: "Has a mistake", input: {}, output: {}, risk: "read",
      async run() { throw new Error("hidden"); } });`,
  "access/rules.ts": `import { defineRestriction } from "@unpublished/sdk";
    export const named = defineRestriction("rental.create", {
      must: ({ record }) => record.name.ne("Nobody"), message: "A rental needs a real name." });`,
};

async function appWith(more: Readonly<Record<string, unknown>> = {}): Promise<string> {
  const folder = mkdtempSync(join(temporary, "app-"));
  for (const [file, content] of Object.entries({ ...files, ...more })) {
    const path = join(folder, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  }
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(join(packages, "public/sdk"), join(folder, "node_modules/@unpublished/sdk"));
  await lockApp(folder);
  return folder;
}

const contentOf = (folder: string) =>
  globSync("**/*", { cwd: folder, exclude: (file) => file === "node_modules" })
    .sort()
    .map((file) => [file, statSync(join(folder, file)).isFile() ? readFileSync(join(folder, file), "utf8") : ""]);

/** Of all databases on the server, those that the kit made. */
async function databasesOfTheKit(): Promise<readonly string[]> {
  const database = await openDatabase(options);
  try {
    const rows = await database.read("019b0000-0000-7000-8000-0000000000aa", ({ build, rows }) =>
      engine === "postgres"
        ? rows(build.selectFrom("pg_catalog.pg_database").select("datname as name"), { name: "text" })
        : rows(build.selectFrom("information_schema.SCHEMATA").select("SCHEMA_NAME as name"), { name: "text" }),
    );
    return rows.map((row) => String(row.name)).filter((found) => found.startsWith("check_"));
  } finally {
    await database.close();
  }
}

const errorOf = async (run: () => Promise<unknown>): Promise<Error & { code?: string }> => {
  const error = await run().then(
    () => assert.fail("It did not fail."),
    (thrown: unknown) => thrown,
  );
  assert.ok(error instanceof Error);
  const shown = inspect(error, { depth: 10 });
  assert.equal(
    [password, encodeURIComponent(password)].some((secret) => shown.includes(secret)),
    false,
    "The password",
  );
  return error;
};

let shared: TestApp;
before(async () => {
  shared = await testApp(await appWith());
});

test("RFC 33 rules 13 and 15: system runs actions in a new workspace, and another one sees nothing of it", async () => {
  const [acme, birch] = [await shared.workspace(), await shared.workspace()];
  assert.notEqual(acme.id, birch.id);
  const { id } = await acme.system.run("rental.create", { name: "Zoé", due: "2020-01-05" });
  const later = await acme.system.run("rental.create", { name: "Ben", due: "2999-01-05" });
  assert.deepEqual(await acme.system.run("rental.check", { rental: id }), { late: true });
  assert.deepEqual(await acme.system.run("rental.check", { rental: later.id }), { late: false });
  const answer = await birch.system.tryRun("rental.check", { rental: id });
  assert.equal(answer.ok ? "found" : answer.code, "data.not_found");
});

test("RFC 33 rule 15: run throws the refusal that tryRun gives", async () => {
  const { system } = await shared.workspace();
  const answer = await system.tryRun("rental.create", { name: "Zoé" });
  assert.ok(!answer.ok && answer.code === "input.invalid" && answer.fields?.join() === "due", inspect(answer));
  const error = await errorOf(() => system.run("rental.create", { name: "Zoé" }));
  assert.ok(error instanceof ActionError);
  assert.deepEqual([error.code, error.message, error.fields], [answer.code, answer.message, answer.fields]);
});

test("(S) RFC 33 rule 14: a restriction of the app stops system too", async () => {
  const { system } = await shared.workspace();
  const error = await errorOf(() => system.run("rental.create", { name: "Nobody", due: "2020-01-05" }));
  assert.deepEqual([error.code, error.message], ["access.restricted", "A rental needs a real name."]);
});

test("RFC 33 rule 10: why an action failed is written for the author, with its place and without its text", async (t) => {
  const { system } = await shared.workspace();
  const written = t.mock.method(process.stderr, "write", () => true);
  const answer = await system.tryRun("rental.fail", {});
  const lines = written.mock.calls.map(({ arguments: [line] }) => String(line)).join("");
  written.mock.restore();
  assert.equal(answer.ok ? "" : answer.code, "action.failed");
  assert.match(lines, /^rental\.fail failed.*actions\/overdue\.ts:\d+:\d+/);
  assert.doesNotMatch(lines, /hidden/);
});

test("RFC 33 rules 8 and 9: with migrations or without, each call has its own database, and the app stays as it was", async () => {
  const [without, folder] = [await appWith(), await appWith()];
  const read = await readModel(folder);
  assert.ok(read.ok);
  await planMigration(folder, read.value.model, read.value.packages);
  await finishMigration(folder, { slug: "first" });
  const all = [without, folder, folder];
  const before = all.map(contentOf);
  const known = await databasesOfTheKit();
  const apps = await Promise.all(all.map((one) => testApp(one)));
  assert.equal((await databasesOfTheKit()).length, known.length + 3);
  const [, first, second] = await Promise.all(
    apps.map(async (app) => {
      const { system } = await app.workspace();
      return { system, id: (await system.run("rental.create", { name: "Zoé", due: "2020-01-05" })).id };
    }),
  );
  assert.equal((await second?.system.tryRun("rental.check", { rental: first?.id }))?.ok, false);
  await Promise.all(apps.map((app) => app.close()));
  assert.deepEqual(await databasesOfTheKit(), known);
  assert.deepEqual(all.map(contentOf), before);
});

test("RFC 33 rule 8: migrations that do not fit the schema are a problem, and none are made in their place", async () => {
  const folder = await appWith({ "migrations/next.json": "{}" });
  assert.equal((await errorOf(() => testApp(folder))).code, "migration.invalid");
});

test("after close, the database is gone and each call is an error at once", async () => {
  const known = await databasesOfTheKit();
  const app = await testApp(await appWith());
  const { system } = await app.workspace();
  await app.close();
  await app.close();
  assert.deepEqual(await databasesOfTheKit(), known);
  for (const call of [() => system.run("rental.check", {}), () => system.tryRun("rental.check", {}), app.workspace]) {
    assert.match((await errorOf(call)).message, /closed/);
  }
});

test("RFC 33 rule 7: an app with a mistake is refused with the text that runApp shows, and no database is left", async () => {
  const known = await databasesOfTheKit();
  const folder = await appWith({ "schema/rental.json": { ...rental, scope: "nowhere" } });
  const prepared = await prepareApp(folder, {});
  const own = prepared.ok ? [] : prepared.problems.filter(({ code }) => code.startsWith("schema."));
  assert.notEqual(own.length, 0);
  const error = await errorOf(() => testApp(folder));
  assert.equal(error.message, own.map(inWords).join(""));
  assert.equal(error.code, own[0]?.code);
  assert.deepEqual(await databasesOfTheKit(), known);
});

test("an app that cannot open once its database was made leaves none behind", async () => {
  const known = await databasesOfTheKit();
  const folder = await appWith({
    "hooks/rental.ts": `import { defineHook } from "@unpublished/sdk";
      export const named = defineHook("app.named", { on: "rental.create", at: "before", async run() {} });`,
  });
  assert.match((await errorOf(() => testApp(folder))).message, /^This app cannot open\. app\.named would have to run/);
  assert.deepEqual(await databasesOfTheKit(), known);
});

test("(S) RFC 33 rule 7: the database that the settings of the app name is never reached, and needs no secret", async (t) => {
  let reached = 0;
  const other = createServer((socket) => {
    reached += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  t.after(() => other.close());
  const address = other.address();
  assert.ok(typeof address === "object" && address !== null);
  const core = {
    ...{ host: "0.0.0.0", databaseEngine: engine === "postgres" ? "mariadb" : "postgres", databaseHost: "127.0.0.1" },
    ...{ databasePort: address.port, databaseName: "live", databaseUser: "live", databaseTls: false },
    ...{ databasePassword: "env:NOT_THERE", databaseCa: "env:NOT_THERE", appKey: "env:NOT_THERE" },
    ...{ databaseMigrationUser: "owner", databaseMigrationPassword: "env:NOT_THERE" },
  };
  const app = await testApp(await appWith({ "app.config.json": { ...files["app.config.json"], settings: { core } } }));
  const { system } = await app.workspace();
  await system.run("rental.create", { name: "Zoé", due: "2020-01-05" });
  await app.close();
  assert.equal(reached, 0);
});

test("RFC 33 rule 3: a setup whose database is not empty is refused, and nothing is made", async () => {
  const known = await databasesOfTheKit();
  const used = join(temporary, "used.json");
  const main = { postgres: known[0], mariadb: "mysql" }[engine];
  writeFileSync(used, JSON.stringify([{ engine, host, port, user, password, database: main }]));
  process.env.APP_TEST_SETUPS_FILE = used;
  try {
    const folder = await appWith();
    assert.equal((await errorOf(() => testApp(folder))).code, "conformance.not_empty");
    assert.deepEqual(await databasesOfTheKit(), known);
  } finally {
    process.env.APP_TEST_SETUPS_FILE = setups;
  }
});

/** Runs a test file of an author, as `node --test` would. It has to end by itself. */
function runFile(folder: string, code: string) {
  const file = join(folder, "app.test.ts");
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(join(packages, "public/testing"), join(folder, "node_modules/@unpublished/testing"));
  writeFileSync(file, `import { test } from "node:test"; import { testApp } from "@unpublished/testing"; ${code}`);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const { status, signal, stdout, stderr } = spawnSync(process.execPath, [file], {
    env,
    timeout: 30_000,
    encoding: "utf8",
  });
  return { status, signal, output: stdout + stderr };
}

test("without close, the process of a test ends by itself, and its database is gone, also when a test fails", async () => {
  const known = await databasesOfTheKit();
  const open = 'const app = await testApp(import.meta.dirname); test("a", async () => { await app.workspace(); });';
  const good = runFile(await appWith(), open);
  assert.deepEqual([good.status, good.signal], [0, null], good.output);
  const bad = runFile(await appWith(), `${open} test("b", () => { throw new Error("no"); });`);
  assert.deepEqual([bad.status, bad.signal], [1, null], bad.output);
  assert.deepEqual(await databasesOfTheKit(), known);
});
