import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lockChecked } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

test("RFC 26 rule 1: lockChecked says which step failed, and that the schema files were not looked at", async () => {
  const config = await lockChecked(await appWith({ ...example, "app.config.json": { app: "helpdesk", plugins: "x" } }));
  assert.deepEqual(config.ok ? [] : [config.problems.map(({ code }) => code), config.notRun], [
    ["app.invalid_config"],
    ["schema"],
  ]);
});

test("RFC 20 rule 53: a folder that only some computers find is a problem before the app is locked", async () => {
  const app = await appWith({ "app.config.json": { app: "helpdesk", plugins: "x" }, "Schema/ticket.json": {} });
  const read = await lockChecked(app);
  assert.deepEqual(read.ok ? [] : read.problems.map(({ code }) => code), ["app.invalid_config", "app.similar_folder"]);
  assert.equal(existsSync(join(app, "plugins.lock.json")), false);
});
