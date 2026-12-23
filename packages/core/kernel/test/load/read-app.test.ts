import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { loadApp, lockApp, readApp } from "@unpublished/kernel";
import { development } from "../support/environments.ts";
import { appWith, plugin, ranIn } from "../support/lockable-apps.ts";
import { writeFiles } from "../support/plugin-folders.ts";

/** An app that is locked, with two plugins that can be loaded. */
async function lockedApp() {
  const app = appWith({ survey: plugin("1.0.0", "csat"), "mail-a": plugin("1.0.0", "mail-a") });
  for (const [name, key] of [
    ["survey", "csat"],
    ["mail-a", "mail-a"],
  ] as const) {
    writeFiles(join(app, "node_modules", name), {
      "index.js": `import { writeFileSync } from "node:fs";
        writeFileSync(new URL("ran", import.meta.url), "");
        export default { key: ${JSON.stringify(key)} };`,
    });
  }
  await lockApp(app);
  return app;
}
const names = (plugins: readonly { name: string }[]) => plugins.map(({ name }) => name);

test("RFC 20 rule 5: readApp gives the app up to its lock file, by package name, and runs no code", async () => {
  const app = await lockedApp();
  const entry = (name: string, key: string) => ({
    ...{ name, key, folder: join(app, "node_modules", name) },
    manifest: { format: 1, key, module: "./index.js" },
  });
  assert.deepEqual(await readApp(app), {
    ok: true,
    app: {
      config: { app: "helpdesk", plugins: ["survey", "mail-a"] },
      resolution: { capabilities: [], needs: [] },
      plugins: [entry("mail-a", "mail-a"), entry("survey", "csat")],
    },
  });
  assert.deepEqual(ranIn(app), []);
});

test("RFC 20 rule 5: readApp refuses an app without a lock file", async () => {
  const result = await readApp(appWith({}));
  assert.deepEqual(result.ok ? [] : result.problems.map(({ code }) => code), ["app.lock_missing"]);
});

test("RFC 20 rule 5: loadApp does not read again what it gets", async () => {
  const app = await lockedApp();
  const read = await readApp(app);
  assert.ok(read.ok);
  writeFiles(app, { "app.config.json": '{ "app": "other", "plugins": [] }', "plugins.lock.json": "" });
  const loaded = await loadApp(app, development, { read: read.app });
  assert.ok(loaded.ok, JSON.stringify(loaded));
  assert.equal(loaded.app.config.app, "helpdesk");
  assert.deepEqual(names(loaded.app.plugins), ["mail-a", "survey"]);
});

test("RFC 20 rule 5: loadApp takes no read app together with the choices for a check", async () => {
  const app = await lockedApp();
  const read = await readApp(app);
  assert.ok(read.ok);
  const { config } = read.app;
  await assert.rejects(loadApp(app, {}, { read: read.app, config }), TypeError);
  await assert.rejects(loadApp(app, {}, { read: read.app, only: [] }), TypeError);
});
