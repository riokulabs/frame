import assert from "node:assert/strict";
import { existsSync, symlinkSync } from "node:fs";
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
  const prepared = await prepareApp(app, {}, { outside: false });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  assert.deepEqual(prepared.value.warnings.slice(1, 2), [expected]);
});

test("RFC 20 rule 53: a name is close with one letter more, less or different", async () => {
  const files = (...folders: string[]) => Object.fromEntries(folders.map((folder) => [`${folder}/a.txt`, ""]));
  const close = ["ACTION", "Hook", "acces", "action", "hook", "shema", "schemas"];
  assert.deepEqual(await warnedAbout(await appWith({ ...example, ...files(...close) })), [
    "ACTION/",
    "Hook/",
    "acces/",
    "action/",
    "hook/",
    "schemas/",
    "shema/",
  ]);
  const ours = ["access", "actions", "hooks", "migrations"];
  const others = ["docs", "options", "sections", "src", "test", "src/schemas", "node_modules/action"];
  assert.deepEqual(await warnedAbout(await appWith({ ...example, ...files(...ours, ...others), schemas: "" })), []);
  assert.deepEqual(await warnedAbout(await appWith({ ...example, Hooks: "a file" })), []);
});

const otherCapitals = (name: string, meant: string) => ({
  code: "app.similar_folder",
  plugins: [],
  message: `The folder "${name}" has to be called "${meant}". With other capital letters, some computers read it and others do not.`,
  where: [`${name}/`],
  fix: `rename it to "${meant}". If there is a folder "${meant}" already, move the files there.`,
});

test("RFC 20 rule 54: a folder that differs from ours only in capital letters is refused, also beside ours", async () => {
  const wrong = ["ACCESS", "Actions", "Hooks", "Jobs", "Migrations", "SCHEMA"];
  const files = Object.fromEntries([...wrong, "Notes", "action"].map((folder) => [`${folder}/a.txt`, ""]));
  const app = await appWith({ ...example, ...files });
  const problems = wrong.map((name) => otherCapitals(name, name.toLowerCase()));
  assert.deepEqual(await readModel(app), { ok: false, problems, notRun: ["schema"] });
  assert.deepEqual(await prepareApp(app, {}, { outside: false }), {
    ...{ ok: false, problems },
    notRun: ["schema", "migrations", "plugins", "code", "tables", "actions", "access"],
  });
});

test("RFC 20 rules 2 and 54: beside a wrong configuration both are named, and no code runs", async () => {
  const code = 'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), "");';
  const files = { "package.json": { type: "module" }, "Hooks/a.js": code, "actions/a.js": code };
  const app = await appWith({ ...example, ...files });
  await prepareApp(app, {}, { outside: false });
  assert.deepEqual(
    ["Hooks/ran", "actions/ran"].map((file) => existsSync(join(app, file))),
    [false, false],
  );
  const wrong = await prepareApp(
    await appWith({ ...example, "app.config.json": {}, "Hooks/a.js": "" }),
    {},
    { outside: false },
  );
  const codes = wrong.ok ? [] : wrong.problems.map(({ code }) => code);
  assert.deepEqual([...new Set(codes)], ["app.invalid_config", "app.similar_folder"]);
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

test("a refused app has the folders that nobody reads beside its problems, whichever step found them", async () => {
  const warned = async (files: object, read: typeof readModel | typeof prepareApp) => {
    const outcome = await read(await appWith({ ...example, ...files }), {});
    assert.ok(!outcome.ok);
    return outcome.warnings?.map(({ where }) => where.join());
  };
  const inSchema = { "schema/late.json": "{" };
  const inAction = { "package.json": { type: "module" }, "actions/a.js": "export default 5;" };
  const similar = { "hook/a.js": "", "shema/a.json": "" };
  for (const [files, read] of [
    [inSchema, readModel],
    [inSchema, prepareApp],
    [inAction, prepareApp],
  ] as const) {
    assert.deepEqual(await warned({ ...files, ...similar }, read), ["hook/", "shema/"]);
    assert.equal(await warned(files, read), undefined);
  }
});
