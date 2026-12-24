// The mode of an app that has a problem (RFC 46 rule 14, RFC 31 rule 4).
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { loadApp } from "@unpublished/kernel";
import { development, production } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

const app = newFolder("app");
/** The code of the plugin throws, so there is always a problem. */
writeFiles(app, {
  "node_modules/mail/package.json": '{ "type": "module" }',
  "node_modules/mail/plugin.manifest.json": '{ "format": 1, "key": "mail", "module": "./index.js" }',
  "node_modules/mail/index.js": 'throw new Error("no");',
});
async function failed(environment: Record<string, string>, settings: Record<string, unknown> = {}) {
  const modes: unknown[] = [];
  const config = { app: "helpdesk", plugins: ["mail"], settings };
  const outcome = await loadApp(app, environment, { config, onMode: (mode) => modes.push(mode) });
  assert.ok(!outcome.ok);
  return { codes: outcome.problems.map(({ code }) => code), modes };
}

test("RFC 46 rule 14: an app whose code or settings have a problem gives its mode too", async () => {
  assert.deepEqual(await failed(development), { codes: ["plugin.load_failed"], modes: [{ mode: "development" }] });
  assert.deepEqual(await failed(production), {
    codes: ["plugin.load_failed"],
    modes: [{ mode: "production", because: "environment" }],
  });
  assert.deepEqual(await failed(development, { core: { port: "many" } }), {
    codes: ["settings.invalid_value"],
    modes: [{ mode: "development" }],
  });
  const both = { ...production, ...development };
  assert.deepEqual(await failed(both, { core: { port: "many", databaseName: "helpdesk" } }), {
    codes: ["settings.invalid_value"],
    modes: [{ mode: "production", because: "databaseName" }],
  });
});

test("RFC 46 rule 14: with a settings file that cannot be read, nobody knows the mode", async () => {
  writeFiles(app, { "computer.json": "{" }); // It might have named another database.
  const environment = { ...development, APP_SETTINGS_FILE: join(app, "computer.json") };
  assert.deepEqual(await failed(environment), { codes: ["settings.file_not_loaded"], modes: [] });
});
