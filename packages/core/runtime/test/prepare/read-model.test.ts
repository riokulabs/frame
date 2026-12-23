import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp, readModel } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

test("RFC 20 rule 4: readModel gives the model, runs no code and reads no secret", async () => {
  const writes = 'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), "");';
  const app = await appWith({
    ...example,
    "app.config.json": { app: "helpdesk", plugins: ["mail"], settings: { mail: { password: "env:NOBODY" } } },
    "actions/reply.js": writes,
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/index.js": writes,
    "node_modules/mail/plugin.manifest.json": {
      ...{ format: 1, key: "mail", module: "./index.js" },
      settings: { type: "object", properties: { password: { type: "string", secret: true } }, required: ["password"] },
    },
  });
  const read = await readModel(app);
  assert.ok(read.ok, JSON.stringify(read));
  assert.deepEqual(
    read.value.model.collections.map(({ name }) => name),
    ["customer", "message", "team", "ticket"],
  );
  // The secret is needed as soon as the app is to run.
  const prepared = await prepareApp(app, {});
  assert.deepEqual(prepared.ok ? [] : prepared.problems.map(({ code }) => code), ["settings.secret_missing"]);
  assert.deepEqual(
    ["actions/ran", "node_modules/mail/ran"].map((file) => existsSync(join(app, file))),
    [false, false],
  );
});

test("RFC 20 rule 4: readModel reads the schema only of an app that can be used", async () => {
  const wrong = { "schema/ticket.json": "{" };
  const unlocked = await readModel(
    await appWith({ ...wrong, "app.config.json": { app: "helpdesk", plugins: "mail" } }),
  );
  assert.deepEqual(unlocked.ok ? [] : [unlocked.problems.map(({ code }) => code), unlocked.notRun], [
    ["app.invalid_config"],
    ["schema"],
  ]);
  const read = await readModel(await appWith({ ...example, ...wrong }));
  assert.deepEqual(read.ok ? [] : [read.problems.map(({ code }) => code), read.notRun], [["schema.invalid_json"], []]);
});

test("RFC 20 rule 10: packages gives the package of each plugin by the key of the plugin", async () => {
  const read = await readModel(
    await appWith({
      ...example,
      "app.config.json": { app: "helpdesk", plugins: ["@acme/mail-plugin"] },
      "node_modules/@acme/mail-plugin/package.json": { type: "module" },
      "node_modules/@acme/mail-plugin/plugin.manifest.json": { format: 1, key: "mail", module: "./index.js" },
    }),
  );
  assert.deepEqual(read.ok ? read.value.packages : read.problems, { mail: "@acme/mail-plugin" });
});
