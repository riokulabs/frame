import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { folderWith, run } from "./support/program.ts";

const ticket = {
  ...{ format: 1, id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace" },
  fields: [{ id: "fld_subject", name: "subject", type: "string", required: true, personal: true }],
};
const appWith = (t: TestContext) =>
  folderWith(t, {
    "app.config.json": { app: "helpdesk", plugins: ["mail"] },
    "schema/ticket.json": ticket,
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": { format: 1, framework: "~0.0.0", key: "mail", module: "./index.js" },
  });
const lockOf = (app: string) => readFileSync(join(app, "plugins.lock.json"), "utf8");

test("RFC 26 rule 49: (S) resolve locks an app and runs no code of it or of a plugin", (t) => {
  const app = appWith(t);
  const code = 'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), "");';
  mkdirSync(join(app, "actions"));
  writeFileSync(join(app, "actions/close.ts"), code);
  writeFileSync(join(app, "node_modules/mail/index.js"), code);
  const stdout = "The app is locked. Commit plugins.lock.json.\n";
  assert.deepEqual(run(app, "resolve"), { status: 0, stdout, stderr: "" });
  const first = lockOf(app);
  const again = "The app was locked already. Nothing has changed.\n";
  assert.deepEqual(run(app, "resolve"), { status: 0, stdout: again, stderr: "" });
  assert.equal(lockOf(app), first);
  assert.deepEqual(
    [existsSync(join(app, "actions/ran")), existsSync(join(app, "node_modules/mail/ran"))],
    [false, false],
  );
});
