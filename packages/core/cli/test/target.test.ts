// Which database a command uses, and what it is called (RFC 26 rules 26 to 28 and 47).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Secret } from "@unpublished/contracts";
import { targetOf } from "../src/target.ts";

interface Case {
  variables?: Record<string, string>;
  /** The text of `.env`. */
  file?: string;
  /** The settings of the framework in the file of APP_SETTINGS_FILE. */
  computer?: object;
  /** Those in app.config.json. */
  config?: object;
}

async function read(t: TestContext, { variables = {}, file, computer, config = {} }: Case) {
  const folder = mkdtempSync(join(tmpdir(), "target-"));
  t.after(() => rmSync(folder, { recursive: true }));
  if (file !== undefined) {
    writeFileSync(join(folder, ".env"), file);
  }
  const path = join(folder, "computer.json");
  if (computer !== undefined) {
    writeFileSync(path, JSON.stringify({ core: computer }));
  }
  const given = computer === undefined ? variables : { ...variables, APP_SETTINGS_FILE: path };
  return targetOf({ folder, settings: { core: config } }, given);
}
async function targetIn(t: TestContext, one: Case) {
  const outcome = await read(t, one);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.target;
}
async function problemsIn(t: TestContext, one: Case) {
  const outcome = await read(t, one);
  return outcome.ok ? [] : outcome.problems;
}
const desk = { databaseEngine: "postgres", databaseHost: "localhost", databaseName: "desk" };

const places: readonly [string, Case][] = [
  ["variables", { variables: { APP__CORE__DATABASE_HOST: "variables" } }],
  [".env", { file: "APP__CORE__DATABASE_HOST=env-file" }],
  ["settings file", { computer: { databaseHost: "computer" } }],
  ["app.config.json", { config: { ...desk, databaseHost: "config" } }],
];
const names = ["desk@variables:5432", "desk@env-file:5432", "desk@computer:5432", "desk@config:5432"];
for (const [index, [place]] of places.entries()) {
  test(`RFC 26 rule 28: the host in ${place} wins over all places behind it`, async (t) => {
    const one = Object.assign({}, ...places.slice(index).map(([, given]) => given));
    assert.equal((await targetIn(t, one)).name, names[index]);
  });
}

test("RFC 26 rule 26: the name always has the port, and an address of IPv6 stands in brackets", async (t) => {
  const { connect: _, ...shown } = await targetIn(t, { config: { ...desk, databaseHost: "::1" } });
  assert.deepEqual(shown, {
    ...{ name: "desk@[::1]:5432", engine: "postgres", host: "::1", port: 5432, database: "desk" },
    mode: { mode: "production", because: "environment" },
  });
  assert.equal((await targetIn(t, { config: { ...desk, databaseEngine: "mariadb" } })).name, "desk@localhost:3306");
  assert.equal((await targetIn(t, { config: { ...desk, databasePort: 6000 } })).name, "desk@localhost:6000");
});

const word = "APP__CORE__ENVIRONMENT=development\n";
const inFile = `${word}APP__CORE__DATABASE_HOST=localhost\nAPP__CORE__DATABASE_NAME=desk\n`;

test("RFC 26 rule 27: it is in development only if the word and the database come from one place", async (t) => {
  const engine = { databaseEngine: "postgres" };
  assert.deepEqual((await targetIn(t, { file: inFile, config: engine })).mode, { mode: "development" });
  const { name, mode } = await targetIn(t, {
    ...{ file: inFile, config: engine, variables: { APP__CORE__DATABASE_HOST: "db.example.com" } },
  });
  assert.deepEqual([name, mode], ["desk@db.example.com:5432", { mode: "production", because: "databaseHost" }]);
});

test("RFC 26 rule 27: another word counts as production, and in app.config.json it is refused", async (t) => {
  const { mode } = await targetIn(t, { variables: { APP__CORE__ENVIRONMENT: "dev" }, config: desk });
  assert.deepEqual(mode, { mode: "production", because: "environment" });
  const problems = await problemsIn(t, { config: { ...desk, environment: "development" } });
  assert.deepEqual(
    problems.map(({ code, where }) => [code, ...where]),
    [["settings.invalid_value", 'app.config.json: settings["core"]["environment"]']],
  );
});

test("RFC 26 rule 28: a named file that is not there, and a setting without a value, are problems", async (t) => {
  const lost = await problemsIn(t, { variables: { APP_SETTINGS_FILE: "/nowhere/settings.json" } });
  assert.deepEqual(
    lost.map(({ code, where }) => [code, ...where]),
    [["settings.file_not_loaded", "/nowhere/settings.json"]],
  );
  const missing = await problemsIn(t, { config: { databaseHost: "localhost" } });
  assert.deepEqual(
    missing.map(({ code, where }) => [code, ...where]),
    [
      ["settings.missing", 'app.config.json: settings["core"]["databaseEngine"]'],
      ["settings.missing", 'app.config.json: settings["core"]["databaseName"]'],
    ],
  );
});

test("RFC 26 rule 28: a misspelled host is a problem, and never hidden by the host of a later place", async (t) => {
  const problems = await problemsIn(t, { variables: { APP__CORE__DATABASE_HOTS: "db.example.com" }, config: desk });
  assert.deepEqual(
    problems.map(({ code, where }) => [code, ...where]),
    [["settings.unknown", "environment: APP__CORE__DATABASE_HOTS"]],
  );
});

const badHost = {
  code: "settings.invalid_value",
  plugins: [],
  message: '"databaseHost" of core is no name of a host and no IP address, so the database has no clear name.',
  where: ['settings["core"]["databaseHost"]'],
  fix: 'write the host alone, such as "db.example.com" or "::1". The port, the user and the password have settings of their own.',
};
const badHosts = [
  "ana:secret@db",
  "secret@db",
  "db:5432",
  "[::1]",
  "postgres://db",
  "/run/postgresql",
  "db1,db2",
  "db example",
  "d\u0435sk.example.com", // The second letter is Cyrillic.
  "db\n",
];
for (const databaseHost of badHosts) {
  test(`(S) RFC 26 rule 26: refuses the host ${JSON.stringify(databaseHost)}, and does not show it`, async (t) => {
    assert.deepEqual(await problemsIn(t, { config: { ...desk, databaseHost } }), [badHost]);
  });
}

test("RFC 26 rule 26: the name of a database has at most 63 bytes, and none that cannot be shown", async (t) => {
  const longest = `${"\u00e9".repeat(31)}a`;
  assert.equal((await targetIn(t, { config: { ...desk, databaseName: longest } })).database, longest);
  for (const databaseName of [`${longest}a`, "desk\u0001"]) {
    const problems = await problemsIn(t, { config: { ...desk, databaseName } });
    assert.deepEqual(
      problems.map(({ code, where }) => [code, ...where]),
      [["settings.invalid_value", 'settings["core"]["databaseName"]']],
    );
  }
});

test("(S) RFC 26 rule 26: names that look alike can be told apart", async (t) => {
  const nameOf = async (databaseName: string) => (await targetIn(t, { config: { ...desk, databaseName } })).name;
  assert.equal(await nameOf("d\u0435sk"), '"d\\u0435sk"@localhost:5432');
  assert.equal(await nameOf('"d\\u0435sk"'), '"\\"d\\\\u0435sk\\""@localhost:5432');
  assert.equal(await nameOf("desk\u200b"), '"desk\\u200b"@localhost:5432');
});

test("(S) RFC 26 rule 28: the connection has what was read for the name, also when .env changed since then", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "target-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const env = (host: string, password: string) =>
    `APP__CORE__DATABASE_HOST=${host}\nAPP__CORE__DATABASE_PASSWORD=env:APP_TOKEN\nAPP_TOKEN=${password}\n`;
  writeFileSync(join(folder, ".env"), env("first", "one"));
  const outcome = await targetOf({ folder, settings: { core: desk } }, {});
  writeFileSync(join(folder, ".env"), env("second", "two"));
  assert.ok(outcome.ok);
  const connection = await outcome.target.connect();
  assert.ok(connection.ok);
  const { core } = connection;
  assert.deepEqual([core.get("databaseHost"), core.get<Secret>("databasePassword").reveal()], ["first", "one"]);
});

test("(S) RFC 26 rule 48: the connection for migrations has the password of their account alone", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "target-"));
  t.after(() => rmSync(folder, { recursive: true }));
  // The key of the app and the password of the other account are nowhere, and nobody misses them.
  const passwords = { databasePassword: "env:NOWHERE", databaseMigrationPassword: "env:OWN", appKey: "env:NO_KEY" };
  const settings = { core: { ...desk, databaseMigrationUser: "owner", ...passwords } };
  const outcome = await targetOf({ folder, settings, forMigrations: true }, { OWN: "geheim" });
  const connection = outcome.ok ? await outcome.target.connect() : outcome;
  assert.ok(connection.ok, JSON.stringify(connection));
  assert.equal(connection.core.get<Secret>("databaseMigrationPassword").reveal(), "geheim");
  assert.equal(connection.core.get("databasePassword"), undefined);
  const ofApp = await targetOf({ folder, settings }, { OWN: "geheim" });
  const refused = ofApp.ok ? await ofApp.target.connect() : ofApp;
  assert.deepEqual(refused.ok || refused.problems.map(({ code }) => code), ["settings.secret_missing"]);
});

const noPipes = process.platform === "win32" ? "Windows has no such pipes" : false;

test("(S) RFC 26 rule 28: no secret is followed", { skip: noPipes, timeout: 5_000 }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "target-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const pipe = join(folder, "password"); // Nobody writes into it, so whoever opens it waits.
  execFileSync("mkfifo", [pipe]);
  const { name } = await targetIn(t, { config: { ...desk, databasePassword: `file:${pipe}` } });
  assert.equal(name, "desk@localhost:5432");
});

test("(S) RFC 26 rule 47: neither the password nor NODE_OPTIONS of .env gets into a process or the answer", async (t) => {
  const before = { ...process.env };
  const file = `${inFile}APP__CORE__DATABASE_PASSWORD=env:TOKEN\nTOKEN=geheim\nNODE_OPTIONS=--no-such-option\n`;
  const target = await targetIn(t, { file, config: { databaseEngine: "postgres" } });
  assert.deepEqual({ ...process.env }, before);
  assert.doesNotMatch(JSON.stringify(target), /geheim|TOKEN/);
  const child = execFileSync(process.execPath, ["-p", "[process.env.TOKEN, process.env.NODE_OPTIONS].join()"], {
    encoding: "utf8",
  });
  assert.equal(child, `,${before.NODE_OPTIONS ?? ""}\n`);
});
