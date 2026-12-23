import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp, readModel } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const merging = "schema.personal_not_set"; // The one that the example has.

/** The folders that are warned about, after the warnings of merging. */
async function warnedAbout(app: string): Promise<string[]> {
  const read = await readModel(app);
  assert.ok(read.ok, JSON.stringify(read));
  const [first, ...others] = read.value.warnings;
  assert.equal(first?.code, merging);
  return others.map(({ code, where }) => {
    assert.equal(code, "app.similar_folder");
    return where.join();
  });
}

test("RFC 20 rules 53 and 54: a folder that nobody reads, with a name close to one of ours, is a warning and stops nothing", async () => {
  const app = await appWith({ ...example, "schemas/late.json": "{" });
  const expected = {
    code: "app.similar_folder",
    plugins: [],
    message: 'The framework does not read the folder "schemas". Its name is close to "schema".',
    where: ["schemas/"],
    fix: 'if you mean "schema", move the files there. Otherwise choose a name that is less close.',
  };
  const prepared = await prepareApp(app, {});
  assert.ok(prepared.ok, JSON.stringify(prepared));
  assert.deepEqual(prepared.value.warnings.slice(1), [expected]);
});

test("RFC 20 rule 53: a name is close with other capital letters, or with one letter more, less or different", async () => {
  const files = (...folders: string[]) => Object.fromEntries(folders.map((folder) => [`${folder}/a.txt`, ""]));
  const close = ["HOOKS", "Migrations", "acces", "action", "hook", "shema", "schemas"];
  assert.deepEqual(await warnedAbout(await appWith({ ...example, ...files(...close) })), [
    "HOOKS/",
    "Migrations/",
    "acces/",
    "action/",
    "hook/",
    "schemas/",
    "shema/",
  ]);
  const ours = ["access", "actions", "hooks", "migrations"];
  const others = ["docs", "options", "sections", "src", "test", "src/schemas", "node_modules/action"];
  assert.deepEqual(await warnedAbout(await appWith({ ...example, ...files(...ours, ...others), schemas: "" })), []);
});

test("the name of such a folder is shown in its safe form", async () => {
  const read = await readModel(await appWith({ ...example, "hook\u202e/a.txt": "" }));
  assert.ok(read.ok);
  assert.deepEqual(
    read.value.warnings.slice(1).map(({ message, where }) => [message, where]),
    [['The framework does not read the folder "hook\\u202e". Its name is close to "hooks".', ['"hook\\u202e"/']]],
  );
});

test("a folder that is read under our name too is none to warn about", async () => {
  // As on a disk that takes `Schema` and `schema` for the same.
  const { "schema/customer.json": customer, ...rest } = example;
  const app = await appWith({ "app.config.json": rest["app.config.json"], "Hooks/customer.json": customer });
  symlinkSync(join(app, "Hooks"), join(app, "hooks"));
  const read = await readModel(app);
  assert.deepEqual(read.ok ? read.value.warnings : read.problems, []);
});
