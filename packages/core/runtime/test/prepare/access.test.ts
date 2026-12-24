import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { type PreparedApp, prepareApp, readModel } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const contracts = join(import.meta.dirname, "../../../contracts");
/** Its files import the framework as those of every app do: by the name of the package. */
async function app(files: Readonly<Record<string, unknown>>): Promise<string> {
  const folder = await appWith({ ...example, "package.json": { type: "module" }, ...files });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(contracts, join(folder, "node_modules/@unpublished/contracts"));
  return folder;
}
const imports = 'import { allow, defineAttribute, defineRestriction, defineRole } from "@unpublished/contracts";\n';
const role = (name: string, ...rights: string[]) =>
  `defineRole("${name}", { grants: [${rights.map((right) => `allow("${right}")`).join(", ")}] })`;
const member = (...roles: string[]) => [{ kind: "member", member: "m", roles } as const];
const mayDo = ({ ruleOf }: PreparedApp, name: string, rights: readonly string[]) =>
  rights.filter((right) => !ruleOf(member(name), right).never);

async function prepared(folder: string): Promise<PreparedApp> {
  const outcome = await prepareApp(folder, {}, { outside: false });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.value;
}
async function failed(folder: string, environment = {}) {
  const outcome = await prepareApp(await migrated(folder), { ...address, ...environment });
  assert.ok(!outcome.ok);
  return outcome;
}
const problem = (code: string, message: string, where: string[], fix: string) => ({ code, message, where, fix });
const threw = (file: string, message: string, line: string) => ({
  ...{ code: "app.load_failed", plugins: [], message: `the error says: ${message}`, where: [file, line] },
  fix: "if a package is missing, install it. Otherwise correct the file.",
});

test("RFC 22 rule 37: the roles and restrictions in access/ hold, from every file at any depth", async () => {
  const value = await prepared(
    await app({
      "access/desk/roles.ts": `${imports} export const agent = ${role("agent", "ticket.read", "ticket.close")};
        export const lead = ${role("lead", "ticket.delete")};`,
      "access/more/deep/reader.js": `${imports} export default ${role("reader", "team.read")};`,
      "access/limits.ts": `${imports} export const named = defineRestriction("ticket.read", {
        must: ({ record }) => record.name.isSet(), message: "It has no name" });`,
    }),
  );
  const rights = ["ticket.read", "ticket.close", "ticket.delete", "team.read"];
  assert.deepEqual(mayDo(value, "agent", rights), ["ticket.read", "ticket.close"]);
  assert.deepEqual(mayDo(value, "lead", rights), ["ticket.delete"]);
  assert.deepEqual(mayDo(value, "reader", rights), ["team.read"]);
  assert.deepEqual(
    value.ruleOf(member("agent"), "ticket.read").must.map(({ message }) => message),
    ["It has no name"],
  );
});

test("RFC 22 rule 38: without a file in access/ an app starts, and nobody may do anything", async () => {
  const empty = await app({});
  mkdirSync(join(empty, "access"));
  for (const folder of [await app({}), empty]) {
    const value = await prepared(folder);
    const rights = [...value.actions.catalog.map(({ name }) => name), "ticket.read", "customer.read"];
    assert.ok(rights.length > 10);
    assert.deepEqual(mayDo(value, "agent", rights), []);
  }
});

test("RFC 22 rule 37: access/ is loaded after the plugins and actions/, and never when the step app fails", async () => {
  const log = (name: string) => `globalThis.order = [...(globalThis.order ?? []), "${name}"];`;
  const order = () => (globalThis as { order?: string[] }).order;
  const files = {
    "app.config.json": { app: "helpdesk", plugins: ["mail"] },
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": { format: 1, key: "mail", module: "./index.js" },
    "node_modules/mail/index.js": `${log("mail")} export default { key: "mail" };`,
    "actions/z.ts": `${log("actions/z.ts")} export const reply = { name: "ticket.reply", summary: "x", input: {},
      output: {}, risk: "low", run() {} };`,
    "access/b.ts": `${imports} ${log("access/b.ts")} export const b = ${role("b")};`,
    "access/a.ts": `${imports} ${log("access/a.ts")} export const a = ${role("a", "ticket.reply")};`,
  };
  const wrong = { ...files, "app.config.json": { app: "helpdesk", plugins: ["mail"], unknown: true } };
  assert.deepEqual((await failed(await app(wrong))).notRun, [
    "schema",
    "migrations",
    "plugins",
    "code",
    "tables",
    "actions",
    "access",
  ]);
  assert.equal(order(), undefined);
  assert.deepEqual(mayDo(await prepared(await app(files)), "a", ["ticket.reply"]), ["ticket.reply"]);
  assert.deepEqual(order(), ["mail", "actions/z.ts", "access/a.ts", "access/b.ts"]);
});

test("RFC 22 rule 37: files of both folders fail in one run, and each earlier step keeps access from running", async () => {
  const wrongRole = { "access/a.ts": `${imports} export const a = ${role("a", "nothing.read")};` };
  const both = await app({ "access/a.ts": 'throw new Error("two");', "actions/b.ts": 'throw new Error("one");' });
  const at = (file: string) => `${pathToFileURL(join(both, file)).href}:1:7`;
  assert.deepEqual(await prepareApp(await migrated(both), address), {
    ok: false,
    problems: [threw("actions/b.ts", "one", at("actions/b.ts")), threw("access/a.ts", "two", at("access/a.ts"))],
    notRun: ["actions", "access"],
    mode: { mode: "development" },
  });
  const plugin = { "app.config.json": { app: "helpdesk", plugins: ["mail"] } };
  const mail = {
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": { format: 1, key: "mail", module: "./index.js" },
    "node_modules/mail/index.js": "export default 7;",
  };
  for (const [files, code, notRun] of [
    [{ "actions/b.ts": "export const b = 7;" }, "action.invalid_definition", ["access"]],
    [{ "schema/ticket.json": "[]" }, "schema.invalid_value", ["migrations", "tables", "actions", "access"]],
    [{ ...plugin, ...mail }, "plugin.load_failed", ["tables", "actions", "access"]],
  ] as const) {
    const outcome = await failed(await app({ ...wrongRole, ...files }));
    assert.deepEqual([outcome.problems.map((one) => one.code), outcome.notRun], [[code], notRun]);
  }
});

test("RFC 22 rules 1 and 2: every mistake in access/ is named in one run, with its file and export", async () => {
  const only =
    "export only what `defineRole`, `defineRestriction` or `defineAttribute` gives. What several files share stands outside access/.";
  const folder = await app({
    "access/a.ts": `${imports} export const agent = ${role("agent", "nothing.read")}; export const helper = 7;`,
    "access/b.ts": `${imports} export const again = ${role("agent")};`,
  });
  assert.deepEqual(await prepareApp(folder, {}, { outside: false }), {
    ok: false,
    problems: [
      problem(
        "access.invalid_rule",
        'No collection and no action gives the right "nothing.read".',
        ["access/a.ts: agent: grants[0].right"],
        'write "<collection>.read" or the name of one action. There is no sign for "all".',
      ),
      problem(
        "access.invalid_rule",
        "This export is no role, restriction or attribute.",
        ["access/a.ts: helper"],
        only,
      ),
      problem(
        "access.invalid_rule",
        '2 roles are called "agent".',
        ["access/a.ts: agent: name", "access/b.ts: again: name"],
        "give each role a name of its own.",
      ),
    ],
    notRun: [],
    mode: { mode: "production", because: "environment" },
  });
});

test("RFC 22 rule 1: a file in access/ that nobody loads is a problem, so no rule is lost", async () => {
  const limit = `${imports} export const a = ${role("a")};`;
  const outside = await app({ "x.ts": limit });
  const folder = await app({
    "access/README.md": "",
    ...{ "access/limits.cjs": limit, "access/limits.mts": limit, "access/limits.tsx": limit },
    "access/none.ts": "export {};",
  });
  symlinkSync(join(outside, "x.ts"), join(folder, "access/file.ts"));
  symlinkSync(outside, join(folder, "access/folder"));
  const placesOf = async (path: string) => (await failed(path)).problems.map(({ code, where }) => [code, ...where]);
  assert.deepEqual(await placesOf(folder), [
    ["app.unexpected_file", "access/README.md"],
    ["app.unexpected_file", "access/file.ts"],
    ["app.unexpected_file", "access/folder"],
    ["app.unexpected_file", "access/limits.cjs"],
    ["app.unexpected_file", "access/limits.mts"],
    ["app.unexpected_file", "access/limits.tsx"],
    ["app.load_failed", "access/none.ts"],
  ]);
  const linked = await app({});
  symlinkSync(join(folder, "access"), join(linked, "access"));
  assert.deepEqual(await placesOf(linked), [["app.unexpected_file", "access"]]);
});

const withSecret = (settings: object, required: string[]) => ({
  "app.config.json": { app: "helpdesk", plugins: ["mail"], settings: { mail: { password: "env:MAIL_PASSWORD" } } },
  "node_modules/mail/package.json": { type: "module" },
  "node_modules/mail/plugin.manifest.json": {
    ...{ format: 1, key: "mail", module: "./index.js" },
    settings: { type: "object", properties: { password: { type: "string", secret: true }, ...settings }, required },
  },
  "node_modules/mail/index.js": 'export default { key: "mail" };',
});

test("S-057.4 no problem of access/ shows a secret, whether the file or a rule throws it", async () => {
  const environment = { MAIL_PASSWORD: "xyzzy\nsecond" };
  const secret = "process.env.TEST_SECRET";
  process.env.TEST_SECRET = environment.MAIL_PASSWORD;
  try {
    const thrown = await failed(
      await app({ ...withSecret({}, []), "access/a.ts": `throw new Error("no access with " + ${secret});` }),
      environment,
    );
    const inRule = await failed(
      await app({
        ...withSecret({}, []),
        "access/a.ts": `${imports} const fail = () => { throw new Error("no access with " + ${secret}); };
          export const a = defineRole("a", { grants: [allow("ticket.read", { where: () => fail() })] });
          export const b = defineRole("B " + ${secret}, { grants: [] });`,
      }),
      environment,
    );
    const unknown = await failed(
      await app({
        ...withSecret({ host: { type: "string" } }, ["host"]),
        "access/a.ts": `throw new Error("no access with " + ${secret});`,
      }),
      environment,
    );
    const because = (text: string) => `The text of the ${text}`;
    assert.deepEqual(
      [thrown, inRule, unknown].map(({ problems }) => problems.map(({ message }) => message)),
      [
        [because("error is left out, because it contains a secret.")],
        Array(2).fill(because("problem is left out, because it contains a secret.")),
        [
          'mail needs the setting "host", and it has no value.',
          because("error is left out, because the secrets of the app are not known."),
        ],
      ],
    );
    assert.ok(!JSON.stringify([thrown, inRule, unknown]).includes("xyzzy"));
  } finally {
    delete process.env.TEST_SECRET;
  }
});

test("S-057.4 no problem of actions/ shows a secret that is used as a name", async () => {
  process.env.TEST_SECRET = "xyzzy";
  try {
    const definition = `{ name: "ticket." + process.env.TEST_SECRET, summary: "", input: {}, output: {}, risk: "low", run() {} }`;
    const folder = await app({ ...withSecret({}, []), "actions/a.ts": `export const a = ${definition};` });
    const { problems } = await failed(folder, { MAIL_PASSWORD: "xyzzy" });
    assert.deepEqual(
      problems.map(({ message }) => message),
      ["The text of the problem is left out, because it contains a secret."],
    );
  } finally {
    delete process.env.TEST_SECRET;
  }
});

test("S-057.4 an action that a plugin adds late and calls like a secret is refused without its name", async () => {
  const secret = "mail.note.xyzzy";
  const files = withSecret({}, []);
  const manifest = "node_modules/mail/plugin.manifest.json";
  const folder = await app({
    ...files,
    [manifest]: { ...files[manifest], schema: ["mail.note"] },
    "node_modules/mail/schema/note.json": {
      ...{ format: 1, id: "col_note", name: "mail.note", plural: "notes", scope: "workspace" },
      fields: [{ id: "fld_text", name: "text", type: "text" }],
    },
    "node_modules/mail/index.js": `const actions = []; const run = () => {};
      const late = { name: "${secret}", summary: "Does it.", input: {}, output: {}, risk: "low", run };
      setImmediate(() => setImmediate(() => actions.push(late)));
      export default { key: "mail", actions };`,
    "actions/slow.ts": `await new Promise((resolve) => setTimeout(resolve, 20));
      export const a = { name: "ticket.reply", summary: "Does it.", input: {}, output: {}, risk: "low", run() {} };`,
  });
  const { problems } = await failed(folder, { MAIL_PASSWORD: secret });
  assert.deepEqual(
    problems.map(({ code, message, where }) => ({ code, message, where })),
    [
      {
        code: "plugin.manifest_mismatch",
        message: "The text of the problem is left out, because it contains a secret.",
        where: ["mail"],
      },
    ],
  );
});

test("RFC 20 rule 5: readModel runs no file of access/, also not a broken one", async () => {
  const folder = await app({ "access/a.ts": "globalThis.accessRan = true; throw 7;", "access/README.md": "" });
  assert.equal((await readModel(folder)).ok, true);
  assert.equal(Reflect.get(globalThis, "accessRan"), undefined);
});

test("RFC 20 rule 9: a warning about a rule arrives with those of the model, and the app starts", async () => {
  const agent = 'defineRole("agent", { grants: [allow("customer.create", { fields: [] })] })';
  const { warnings } = await prepared(await app({ "access/a.ts": `${imports} export const agent = ${agent};` }));
  assert.deepEqual(warnings.slice(1), [
    problem(
      "access.cannot_create",
      '"agent" may create a customer, but may not give what each one needs: name.',
      ["access/a.ts: agent: grants[0]"],
      "name each of them in `fields` of one grant, or give it a default in the schema.",
    ),
  ]);
});
