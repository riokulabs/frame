import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Secret } from "@unpublished/contracts";
import { loadApp, lockApp } from "@unpublished/kernel";
import { development, production } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

/** An app with these plugins and settings. Each plugin writes the file `ran` when its code runs. */
function appWith(plugins: Record<string, unknown>, settings: object) {
  const app = newFolder("app");
  writeFiles(app, { "app.config.json": JSON.stringify({ app: "helpdesk", plugins: Object.keys(plugins), settings }) });
  for (const [key, stated] of Object.entries(plugins)) {
    writeFiles(join(app, "node_modules", key), {
      "package.json": '{ "type": "module" }',
      "plugin.manifest.json": JSON.stringify({ format: 1, key, module: "./index.js", settings: stated }),
      "index.js": `import { writeFileSync } from "node:fs";
        writeFileSync(new URL("ran", import.meta.url), "");
        export default { key: ${JSON.stringify(key)} };`,
    });
  }
  const ran = () => Object.keys(plugins).filter((key) => existsSync(join(app, "node_modules", key, "ran")));
  return { app, ran };
}

const ofMail = {
  type: "object",
  properties: { host: { type: "string" }, port: { type: "integer" }, password: { type: "string", secret: true } },
  required: ["host"],
};

test("RFC 10 rule 40: every mistake in the settings is reported at once, and no plugin's code has run", async () => {
  const wrong = { "mail-a": { port: "x", password: "env:NOBODY" } };
  const { app, ran } = appWith({ "mail-a": ofMail, alerts: "x", plain: undefined }, wrong);
  const file = join(app, "computer.json");
  writeFiles(app, { "computer.json": '{ "mail-a": { "prot": 1 } }' });
  await lockApp(app);
  const result = await loadApp(app, { ...development, APP_SETTINGS_FILE: file, APP__MAIL_A__PORT: "x" });
  assert.deepEqual(result.ok ? [] : result.problems.map(({ code, where }) => [code, ...where]), [
    ["plugin.invalid_manifest", "alerts: settings"],
    ["settings.invalid_value", 'app.config.json: settings["mail-a"]["port"]'],
    ["settings.unknown", `${file}: ["mail-a"]["prot"]`],
    ["settings.invalid_value", "environment: APP__MAIL_A__PORT"],
    ["settings.missing", 'app.config.json: settings["mail-a"]["host"]'],
    ["settings.secret_missing", 'app.config.json: settings["mail-a"]["password"]'],
  ]);
  assert.deepEqual(ran(), []);
});

test("RFC 37 rule 6 and RFC 10 rule 52: what the environment says about the addresses of REST stops the start", async () => {
  const manifest = new URL("../../../../plugins/edge-rest/plugin.manifest.json", import.meta.url);
  const { settings } = JSON.parse(readFileSync(manifest, "utf8"));
  for (const own of [{}, { rest: { off: ["ticket.create"] } }]) {
    const { app, ran } = appWith({ rest: settings }, own);
    await lockApp(app);
    const refused = await loadApp(app, { ...development, APP__REST__OFF: '["ticket.create"]' });
    assert.deepEqual(refused.ok ? [] : refused.problems.map(({ code, where }) => [code, ...where]), [
      ["settings.invalid_value", "environment: APP__REST__OFF"],
    ]);
    assert.deepEqual(ran(), []);
    assert.equal((await loadApp(app, development)).ok, true);
  }
});

test("S-012.4 a plugin of a loaded app has its settings, from the environment of the process unless told otherwise", async () => {
  const { app, ran } = appWith({ "mail-a": ofMail }, { "mail-a": { host: "h", password: "env:MAIL_PASSWORD" } });
  const environment = { ...development, MAIL_PASSWORD: "hunter2", APP__MAIL_A__PORT: "25" };
  await lockApp(app);
  const given = await loadApp(app, environment);
  assert.ok(given.ok);
  const { settings } = given.app.contextOf("mail-a");
  assert.deepEqual([settings.get("port"), settings.get<Secret>("password").reveal()], [25, "hunter2"]);
  assert.deepEqual(ran(), ["mail-a"]);
  Object.assign(process.env, environment);
  try {
    const own = await loadApp(app);
    assert.equal(own.ok && own.app.settingsMark, given.app.settingsMark);
  } finally {
    for (const name of Object.keys(environment)) {
      Reflect.deleteProperty(process.env, name);
    }
  }
});

test("RFC 31 rule 4: a loaded app says its mode, and which setting keeps it from being in development", async () => {
  const { app } = appWith({}, {});
  await lockApp(app);
  const modeWith = async (environment: Record<string, string>) => {
    const outcome = await loadApp(app, environment);
    return outcome.ok ? outcome.app.mode : outcome.problems;
  };
  assert.deepEqual(await modeWith(development), { mode: "development" });
  assert.deepEqual(await modeWith(production), { mode: "production", because: "environment" });
  const elsewhere = join(app, "computer.json");
  writeFiles(app, { "computer.json": '{ "core": { "databaseHost": "db.internal" } }' });
  assert.deepEqual(await modeWith({ ...production, ...development, APP_SETTINGS_FILE: elsewhere }), {
    ...{ mode: "production", because: "databaseHost" },
  });
});
