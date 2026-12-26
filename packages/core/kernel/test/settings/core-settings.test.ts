// The settings of the framework itself (RFC 20 rules 27, 28, 32 and 33).
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { inspect } from "node:util";
import type { AppConfig, Secret } from "@unpublished/contracts";
import { type LoadOptions, loadApp } from "@unpublished/kernel";
import { production } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

type Environment = Record<string, string>;
const inConfig = (name: string) => `app.config.json: settings["core"]["${name}"]`;

/** An app with these settings, and with a plugin whose package has the name `core`. */
function appWith(core: unknown, ofPlugin: object = {}, more: object = {}) {
  const app = newFolder("app");
  const module = "./index.js";
  const properties = { host: { type: "string" }, password: { type: "string", secret: true }, ...more };
  writeFiles(join(app, "node_modules/core"), {
    "package.json": '{ "type": "module" }',
    "plugin.manifest.json": JSON.stringify({
      format: 1,
      key: "mail",
      module,
      settings: { type: "object", properties },
    }),
    "index.js": 'export default { key: "mail" };',
  });
  const config: AppConfig = { app: "helpdesk", plugins: ["core"], settings: { core, mail: ofPlugin } };
  return (environment: Environment = {}, options: LoadOptions = {}) =>
    loadApp(app, { ...production, ...environment }, { config, ...options });
}
type Load = ReturnType<typeof appWith>;

async function loaded(...[load, environment, options]: [Load, Environment?, LoadOptions?]) {
  const outcome = await load(environment, options);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.app;
}
async function problemsOf(...[load, environment, options]: [Load, Environment?, LoadOptions?]) {
  const outcome = await load(environment, options);
  return outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, ...where]);
}

test("RFC 20 rule 28: each setting has its value or its default, and the secrets are followed", async () => {
  const values = {
    ...{ databaseEngine: "mariadb", databaseHost: "db.internal", databasePort: 3307, databaseName: "helpdesk" },
    ...{ databaseUser: "app", databaseTls: false, databaseConnections: 1000 },
    ...{ databaseMigrationUser: "owner", databaseAppHost: "10.0.0.1" },
  };
  const secrets = { databasePassword: "env:DB_PASSWORD", databaseCa: "env:DB_CA" };
  const { core } = await loaded(appWith({ ...values, ...secrets }), { DB_PASSWORD: "hunter2", DB_CA: "certificate" });
  for (const [name, value] of Object.entries(values)) {
    assert.equal(core.get(name), value, name);
  }
  assert.equal(core.get<Secret>("databasePassword").reveal(), "hunter2");
  assert.equal(core.get<Secret>("databaseCa").reveal(), "certificate");
  const empty = (await loaded(appWith({}), {}, { outside: false })).core;
  assert.deepEqual(JSON.parse(JSON.stringify(empty)), {
    ...{
      databaseTls: true,
      databaseConnections: 10,
      bodyLimit: 1_048_576,
      port: 3000,
      workspaceHeader: false,
      jobPlaces: 5,
      requestsAtOnce: 1000,
      signUp: false,
      failuresPerNetwork: 100,
      signUpsPerNetwork: 5,
      workspaces: "one",
      proxies: [],
    },
  });
  assert.throws(() => empty.get("databaseColour"), { code: "plugin.undeclared_setting", message: /^core reads / });
});

test("RFC 20 rule 28: a wrong value of each setting is refused, and so is a name that is none", async () => {
  const wrong = {
    ...{ databaseEngine: "sqlite", databaseHost: "", databasePort: 0, databaseName: "", databaseUser: "" },
    ...{ databasePassword: "hunter2", databaseTls: "false", databaseCa: "certificate", databaseConnections: 0 },
    ...{ databaseMigrationUser: "", databaseMigrationPassword: "hunter2", databaseAppHost: "" },
  };
  // Every driver would take these in place of an empty text.
  const ofDriver = { PGHOST: "elsewhere", PGDATABASE: "other", PGUSER: "root" };
  const names = Object.keys(wrong).sort();
  assert.deepEqual(
    await problemsOf(appWith(wrong), ofDriver),
    names.map((name) => ["settings.invalid_value", inConfig(name)]),
  );
  for (const [name, value] of [
    ["databasePort", 65_536],
    ["databaseConnections", 1001],
    ["jobPlaces", -1],
    ["jobPlaces", 101],
    ["jobPlaces", 1.5],
  ] as const) {
    assert.deepEqual(await problemsOf(appWith({ [name]: value })), [["settings.invalid_value", inConfig(name)]]);
  }
  const outcome = await appWith({ databaseHots: "x" })({ APP__CORE__DATABASE_NAMES: "x" });
  assert.deepEqual(outcome.ok ? [] : outcome.problems, [
    {
      ...{ code: "settings.unknown", plugins: [], message: 'core has no setting "databaseHots".' },
      ...{ where: [inConfig("databaseHots")], fix: 'write "databaseHost", or take it out.' },
    },
    {
      ...{ code: "settings.unknown", plugins: [], where: ["environment: APP__CORE__DATABASE_NAMES"] },
      message: 'No setting of this app has the variable "APP__CORE__DATABASE_NAMES".',
      fix: 'write "APP__CORE__DATABASE_NAME", or take it out.',
    },
  ]);
});

test("an app with many companies needs another database for the list of them", async () => {
  const many = { databaseName: "desk", workspaces: "many" };
  const control = inConfig("controlDatabaseName");
  assert.deepEqual(await problemsOf(appWith(many)), [["settings.missing", control]]);
  assert.deepEqual(await problemsOf(appWith(many), {}, { outside: false }), [], "nothing is missing in a check");
  const same = { ...many, controlDatabaseName: "desk" };
  assert.deepEqual(await problemsOf(appWith(same)), [
    ["settings.invalid_value", 'settings["core"]["controlDatabaseName"]'],
  ]);
  assert.deepEqual(await problemsOf(appWith({ ...many, controlDatabaseName: "desk_list" })), []);
  assert.deepEqual(await problemsOf(appWith({ ...same, workspaces: "one" })), [], "with one, nobody uses it");
  assert.deepEqual(await problemsOf(appWith({ workspaces: "two" })), [
    ["settings.invalid_value", inConfig("workspaces")],
  ]);
});

test("RFC 26 rule 27: the kind of environment comes from a variable or the file of the computer", async () => {
  const load = appWith({});
  // Absent, so that a reader can take it for production.
  assert.equal((await loaded(load)).core.get("environment"), undefined);
  const file = join(newFolder("computer"), "settings.json");
  for (const word of ["development", "test", "production"]) {
    assert.equal((await loaded(load, { APP__CORE__ENVIRONMENT: word })).core.get("environment"), word);
    writeFiles(join(file, ".."), { "settings.json": JSON.stringify({ core: { environment: word } }) });
    assert.equal((await loaded(load, { APP_SETTINGS_FILE: file })).core.get("environment"), word);
  }
  for (const word of ["staging", "Test", ""]) {
    const outcome = await load({ APP__CORE__ENVIRONMENT: word });
    const [problem, ...others] = outcome.ok ? [] : outcome.problems;
    assert.deepEqual(
      [problem?.code, problem?.where, others],
      ["settings.invalid_value", ["environment: APP__CORE__ENVIRONMENT"], []],
    );
    assert.match(problem?.fix ?? "", /"development", "test"(?:,| or| and) "production"/);
    assert.ok(word === "" || !JSON.stringify(outcome).includes(word));
  }
});

test("RFC 26 rule 27: the configuration of the app never says in which kind of environment it runs", async () => {
  const expected = {
    ...{ code: "settings.invalid_value", plugins: [], where: [inConfig("environment")] },
    message: '"environment" of core comes only from outside the app, and never from app.config.json.',
    fix: 'take it out, and write "development", "test" or "production" in the variable APP__CORE__ENVIRONMENT.',
  };
  for (const given of ["development", "test", "production", "staging", 1, "env:KIND"]) {
    for (const environment of [{}, { APP__CORE__ENVIRONMENT: "test" }]) {
      const outcome = await appWith({ environment: given })(environment);
      assert.deepEqual(outcome.ok ? [] : outcome.problems, [expected]);
    }
  }
  // A plugin may have a setting of this name, and it stands where the others of the plugin stand.
  const properties = { environment: { type: "string" } };
  assert.equal(
    (await loaded(appWith({}, { environment: "sandbox" }, properties))).contextOf("core").settings.get("environment"),
    "sandbox",
  );
});

test("RFC 20 rule 29: a setting that the app cannot do without is missing", async () => {
  const load = appWith({ databaseEngine: "postgres" });
  const outcome = await load(
    { APP__CORE__DATABASE_USER: "app" },
    { required: ["databaseEngine", "databaseHost", "databaseUser"] },
  );
  assert.deepEqual(outcome.ok ? [] : outcome.problems, [
    {
      ...{ code: "settings.missing", plugins: [], where: [inConfig("databaseHost")] },
      message: 'core needs the setting "databaseHost", and it has no value.',
      fix: "write it there, or in the variable APP__CORE__DATABASE_HOST.",
    },
  ]);
  assert.deepEqual(await problemsOf(load), []);
});

test("RFC 20 rule 32: no plugin gets a setting of the framework, also none whose package is called core", async () => {
  const load = appWith({ databaseHost: "db.internal", databasePassword: "env:DB_PASSWORD" }, { host: "mail.internal" });
  const app = await loaded(load, { DB_PASSWORD: "hunter2" });
  for (const plugin of ["core", "mail", ""]) {
    const { settings } = app.contextOf(plugin);
    for (const name of ["databaseHost", "databasePassword"]) {
      assert.throws(() => settings.get(name), { code: "plugin.undeclared_setting" });
    }
    assert.ok(!inspect(settings).includes("database"));
  }
  assert.equal(app.contextOf("core").settings.get("host"), "mail.internal");
  // A problem of that plugin still names its package.
  const outcome = await appWith({}, { host: 1 })();
  assert.deepEqual(outcome.ok ? [] : outcome.problems.map((problem) => "plugins" in problem && problem.plugins), [
    ["core"],
  ]);
});

test("RFC 20: the password stands neither in the printed app nor in a problem", async () => {
  const password = "hunter2";
  const app = await loaded(appWith({ databasePassword: "env:DB_PASSWORD" }), { DB_PASSWORD: password });
  const everything = { depth: Number.POSITIVE_INFINITY, showHidden: true };
  for (const text of [inspect(app, everything), JSON.stringify(app), JSON.stringify({ ...app.core })]) {
    assert.ok(!text.includes(password), text);
  }
  assert.ok(JSON.stringify(app).includes('"databasePassword":"[secret]"'));

  const outcomes = [
    await appWith({ databasePassword: password })(),
    await appWith({})({ APP__CORE__DATABASE_PASSWORD: password }),
    await appWith({ databasePassword: "env:DB_PASSWORD", databasePort: 0 })({ DB_PASSWORD: password }),
    await appWith(password)(),
  ];
  for (const outcome of outcomes) {
    assert.ok(!outcome.ok && outcome.problems.length === 1);
    assert.ok(!JSON.stringify(outcome).includes(password), JSON.stringify(outcome));
  }
});

test("RFC 20 rule 33: a check follows no reference of the framework, and has the mark of the whole app", async () => {
  const load = appWith({ databasePassword: "env:DB_PASSWORD" }, { password: "env:DB_PASSWORD" });
  assert.deepEqual(await problemsOf(appWith({ databasePassword: "env:DB_PASSWORD" })), [
    ["settings.secret_missing", inConfig("databasePassword")],
  ]);
  assert.deepEqual(await problemsOf(appWith({ databasePassword: "env:DB_PASSWORD" }), {}, { only: [] }), []);
  let looks = 0;
  const watched = Object.defineProperty({}, "DB_PASSWORD", { get: () => `${++looks}` });
  await loaded(appWith({ databasePassword: "env:DB_PASSWORD" }), watched, { only: [] });
  assert.equal(looks, 0);
  // A plugin names the same variable. It gets the secret, and the framework still does not.
  const environment = { DB_PASSWORD: "hunter2" };
  const check = await loaded(load, environment, { only: ["core"] });
  assert.equal(check.core.get("databasePassword"), undefined);
  assert.equal(check.contextOf("core").settings.get<Secret>("password").reveal(), "hunter2");
  const whole = await loaded(load, environment);
  assert.equal(check.settingsMark, whole.settingsMark);
  assert.notEqual(
    whole.settingsMark,
    (await loaded(appWith({}, { password: "env:DB_PASSWORD" }), environment)).settingsMark,
  );
  // What stands there is checked all the same.
  assert.deepEqual(await problemsOf(appWith({ databasePassword: "hunter2" }), {}, { only: [] }), [
    ["settings.invalid_value", inConfig("databasePassword")],
  ]);
});
