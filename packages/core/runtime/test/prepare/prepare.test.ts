import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, constants, openSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

test("S-022.1 the folder of an app without plugins gives the catalog of its schema", async () => {
  const prepared = await prepareApp(await appWith(example), {});
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const { actions, app, warnings } = prepared.value;
  assert.deepEqual(
    actions.catalog.map(({ name }) => name),
    [
      ...["customer.create", "customer.delete", "customer.restore", "customer.update"],
      "message.create", // Append-only.
      ...["team.create", "team.delete", "team.restore", "team.update"],
      ...["ticket.close", "ticket.create", "ticket.delete", "ticket.reopen"],
      ...["ticket.restore", "ticket.update", "ticket.wait"],
    ],
  );
  assert.deepEqual([app.config.app, app.plugins], ["helpdesk", []]);
  assert.deepEqual(
    warnings.map(({ code, where }) => [code, ...where.map((at) => (typeof at === "string" ? at : at.file))]),
    [["schema.personal_not_set", "schema/message.json"]],
  );
});

test("RFC 20 rules 1 to 3: every step that can run gives its problems, and the others are named", async () => {
  const outcome = async (files: Record<string, unknown>) => {
    const prepared = await prepareApp(await appWith({ ...example, ...files }), {});
    return prepared.ok ? [] : [prepared.problems.map(({ code }) => code), prepared.notRun];
  };

  assert.deepEqual(
    await outcome({ "app.config.json": { app: "helpdesk", plugins: "mail" }, "schema/ticket.json": "{" }),
    [["app.invalid_config"], ["schema", "plugins", "code", "actions"]],
  );
  const both = {
    "app.config.json": { app: "helpdesk", plugins: ["mail"] },
    "schema/ticket.json": "{",
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": { format: 1, key: "mail", module: "./index.js" },
  };
  assert.deepEqual(await outcome(both), [["schema.invalid_json", "plugin.load_failed"], ["actions"]]);
});

test("RFC 20 rule 5: all steps see the same configuration, because it is read only once", {
  timeout: 5_000,
}, async (t) => {
  const app = await appWith(example);
  // A pipe gives its content once. Whoever reads it again waits.
  const config = join(app, "app.config.json");
  rmSync(config);
  execFileSync("mkfifo", [config]);
  t.after(() => closeSync(openSync(config, constants.O_RDWR | constants.O_NONBLOCK))); // Lets a second reader go.
  const [prepared] = await Promise.all([
    prepareApp(app, {}),
    writeFile(config, JSON.stringify(example["app.config.json"])),
  ]);
  assert.ok(prepared.ok, JSON.stringify(prepared));
});
