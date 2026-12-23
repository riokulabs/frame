import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { inspect } from "node:util";
import type { LoadedApp } from "@unpublished/contracts";
import { type LoadOptions, loadApp, lockApp } from "@unpublished/kernel";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

const nothing: LoadOptions = { outside: false };
const password = "hunter2 opens it";

/** An app with the plugin `mail`, whose host and password are required, and these settings. */
async function appWith(settings: object): Promise<string> {
  const app = newFolder("app");
  const stated = {
    type: "object",
    properties: {
      host: { type: "string" },
      port: { type: "integer", default: 587 },
      password: { type: "string", secret: true },
    },
    required: ["host", "password"],
  };
  writeFiles(app, { "app.config.json": JSON.stringify({ app: "helpdesk", plugins: ["mail"], settings }) });
  writeFiles(join(app, "node_modules/mail"), {
    "package.json": '{ "type": "module" }',
    "plugin.manifest.json": JSON.stringify({ format: 1, key: "mail", module: "./index.js", settings: stated }),
    "index.js": 'export default { key: "mail" };',
  });
  await lockApp(app);
  return app;
}
async function loaded(app: string, environment: Record<string, string>, options = nothing): Promise<LoadedApp> {
  const outcome = await loadApp(app, environment, options);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.app;
}
const problemsOf = async (...given: Parameters<typeof loadApp>) => {
  const outcome = await loadApp(...given);
  return outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, ...where]);
};

test("RFC 26 rule 18: with nothing from outside, no variable, no file and no reference is read", async () => {
  const app = await appWith({ mail: { password: "env:DB_PASSWORD" }, core: { databasePassword: "file:/nowhere" } });
  const file = join(app, "computer.json");
  writeFiles(app, {
    "computer.json": '{ "mail": { "port": 26 }, "core": { "databaseHost": "db" } }',
    "broken.json": "{",
  });
  const from = { APP__MAIL__HOST: "smtp", APP__MAIL__PROT: "1", DB_PASSWORD: password };
  for (const path of [file, join(app, "broken.json"), join(app, "absent.json")]) {
    const looks: PropertyKey[] = [];
    const watched = new Proxy<Record<string, string>>(
      { ...from, APP_SETTINGS_FILE: path },
      {
        get: (given, name) => {
          looks.push(name);
          return Reflect.get(given, name);
        },
        ownKeys: (given) => {
          looks.push("all names");
          return Reflect.ownKeys(given);
        },
      },
    );
    const { core, contextOf } = await loaded(app, watched);
    const { settings } = contextOf("mail");
    assert.deepEqual(
      [settings.get("host"), settings.get("port"), settings.get("password")],
      [undefined, 587, undefined],
    );
    assert.deepEqual([core.get("databaseHost"), core.get("databasePassword")], [undefined, undefined]);
    assert.deepEqual(looks, []);
  }
});

test("RFC 26 rule 18: with nothing from outside, a required setting without a value is no problem", async () => {
  const app = await appWith({});
  const required = ["databaseHost"];
  await loaded(app, {}, { ...nothing, required });
  // Without the option, and with it turned on, all is as before.
  for (const options of [{ required }, { required, outside: true }]) {
    assert.deepEqual(await problemsOf(app, {}, options), [
      ["settings.missing", 'app.config.json: settings["core"]["databaseHost"]'],
      ["settings.missing", 'app.config.json: settings["mail"]["host"]'],
      ["settings.missing", 'app.config.json: settings["mail"]["password"]'],
    ]);
  }
});

test("RFC 26 rule 18: with nothing from outside, a wrong value in app.config.json is still a problem", async () => {
  const app = await appWith({ mail: { port: "x", prot: 1, password }, core: { databasePort: 0 } });
  // The right port in a variable changes nothing.
  assert.deepEqual((await problemsOf(app, { APP__MAIL__PORT: "25" }, nothing)).sort(), [
    ["settings.invalid_value", 'app.config.json: settings["core"]["databasePort"]'],
    ["settings.invalid_value", 'app.config.json: settings["mail"]["password"]'],
    ["settings.invalid_value", 'app.config.json: settings["mail"]["port"]'],
    ["settings.unknown", 'app.config.json: settings["mail"]["prot"]'],
  ]);
});

test("RFC 26 rule 18: the value behind a reference is nowhere in an app that was read with nothing from outside", async () => {
  const app = await appWith({ mail: { password: "env:DB_PASSWORD" }, core: { databasePassword: "env:DB_PASSWORD" } });
  process.env.DB_PASSWORD = password;
  try {
    const outcome = await loadApp(app, undefined, nothing);
    assert.ok(outcome.ok);
    const { contextOf, holdsSecret } = outcome.app;
    assert.equal(holdsSecret(password), false);
    for (const given of [outcome, contextOf("mail"), contextOf("mail").settings]) {
      assert.ok(!inspect(given, { depth: Number.POSITIVE_INFINITY, showHidden: true }).includes(password));
      assert.ok(!JSON.stringify(given).includes(password));
    }
  } finally {
    Reflect.deleteProperty(process.env, "DB_PASSWORD");
  }
});
