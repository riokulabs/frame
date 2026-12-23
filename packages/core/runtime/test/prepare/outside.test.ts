import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const appNeedingMail = () =>
  appWith({
    ...example,
    "app.config.json": { app: "helpdesk", plugins: ["mail"], settings: { mail: { password: "env:DB_PASSWORD" } } },
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": {
      ...{ format: 1, key: "mail", module: "./index.js" },
      settings: {
        type: "object",
        properties: { host: { type: "string" }, password: { type: "string", secret: true } },
        required: ["host", "password"],
      },
    },
    "node_modules/mail/index.js": 'export default { key: "mail" };',
  });

test("RFC 26 rule 17: an app can be prepared with nothing from outside", async () => {
  const app = await appNeedingMail();
  const environment = { DB_PASSWORD: "hunter2", APP__MAIL__HOST: "smtp", APP_SETTINGS_FILE: "/nowhere.json" };
  const prepared = await prepareApp(app, environment, { outside: false });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  assert.equal(prepared.value.app.contextOf("mail").settings.get("host"), undefined);
  assert.ok(!inspect(prepared, { depth: Number.POSITIVE_INFINITY, showHidden: true }).includes("hunter2"));

  const before = await prepareApp(app, {});
  assert.deepEqual(before.ok ? [] : before.problems.map(({ code }) => code), [
    "settings.missing",
    "settings.secret_missing",
  ]);
});
