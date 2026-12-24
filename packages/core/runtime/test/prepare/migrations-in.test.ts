// An app without migrations of its own, for a test (RFC 33 rule 8).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { relative } from "node:path";
import { test } from "node:test";
import { finishMigration, planMigration } from "@unpublished/database";
import { type PrepareOptions, prepareApp, readModel } from "@unpublished/runtime";
import { address, appWith, example } from "../support/example-app.ts";

/** A folder that has only the first migration for the model of this app. */
async function migrationsFor(app: string): Promise<string> {
  const [read, folder] = [await readModel(app), await appWith({})];
  assert.ok(read.ok);
  await planMigration(folder, read.value.model, read.value.packages);
  await finishMigration(folder, { slug: "test" });
  return folder;
}

const codesOf = async (app: string, options?: PrepareOptions) => {
  const prepared = await prepareApp(app, address, options);
  return prepared.ok ? prepared.value.history.finished.length : prepared.problems.map(({ code }) => code);
};

test("RFC 33 rule 8: the migrations of an app can stand in another folder, and have to be right for its model", async () => {
  const app = await appWith(example);
  assert.deepEqual(await codesOf(app), ["migration.missing"]);
  const folder = await migrationsFor(app);
  assert.equal(await codesOf(app, { migrationsIn: folder }), 1);
  assert.equal(await codesOf(app, { migrationsIn: relative(process.cwd(), folder) }), 1);
  assert.equal(existsSync(`${app}/migrations`), false);

  const { "schema/ticket.json": _, "schema/message.json": __, ...less } = example;
  const other = await migrationsFor(await appWith(less));
  assert.deepEqual(await codesOf(app, { migrationsIn: other }), ["migration.missing"]);
});
