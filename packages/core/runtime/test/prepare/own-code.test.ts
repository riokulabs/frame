import assert from "node:assert/strict";
import { readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const esModule = { "package.json": { type: "module" } };
/** The code of a definition without a mistake. `more` stands behind its other entries, so it wins. */
const action = (name: string, more = "") =>
  `{ kind: "action", name: "${name}", summary: "x", input: {}, output: {}, risk: "low", run: () => "${name}", ${more} }`;

test("S-022.1 the app's own actions stand in the catalog, each with its function", async () => {
  const prepared = await prepareApp(
    await appWith({
      ...{ ...example, ...esModule },
      "actions/tickets/close.ts": `const late = ${action("ticket.merge")};
        export { late };
        export const change = ${action("team.rename", 'run: () => { late.run = () => "changed"; return "team.rename"; }')};`,
      "actions/reply.js": `export default ${action("ticket.reply")};`,
    }),
    {},
    { outside: false },
  );
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const { actions, run } = prepared.value;
  assert.deepEqual(
    actions.catalog.filter(({ source }) => source === "code").map(({ name, owner }) => [name, owner]),
    [
      ["core.role.give", "core"],
      ["core.role.take", "core"],
      ["core.token.create", "core"],
      ["core.token.replace", "core"],
      ["core.token.stop", "core"],
      ["team.rename", "app"],
      ["ticket.merge", "app"],
      ["ticket.reply", "app"],
    ],
  );
  const results = [...run].map(([name, own]) => [name, (own as () => unknown)()]);
  assert.deepEqual(results, [
    ["ticket.reply", "ticket.reply"],
    ["team.rename", "team.rename"],
    ["ticket.merge", "ticket.merge"],
  ]);
});

test("each folder can hold every kind, and what two files export is there once", async () => {
  const all = `export const reply = ${action("ticket.reply")};
    export const look = { kind: "hook", id: "app.look", on: "ticket.reply", at: "before", run() {} };
    export const remind = { kind: "job", name: "ticket.remind", summary: "x", input: {}, run() {} };
    export const agent = { kind: "role", name: "agent", written: { grants: [{ right: "ticket.read" }] } };
    const named = ({ record }) => record.name.isSet();
    export const teams = { kind: "attribute", name: "teams", written: { from: "team", where: named } };
    const must = ({ record, principal }) => record.team.in(principal.teams);
    export const own = { kind: "restriction", right: "ticket.read", written: { must, message: "Not your team" } };
    export const hello = { kind: "route", name: "GET /hello", written: { handle: () => "" } };
    export const names = { kind: "service", name: "names", create: () => ({ all() {} }) };`;
  for (const folder of ["actions", "hooks", "jobs", "access", "routes", "services"]) {
    const app = await appWith({
      ...{ ...example, ...esModule, [`${folder}/all.js`]: all },
      "routes/again.js": `export * from "../${folder}/all.js";`,
    });
    const prepared = await prepareApp(app, {}, { outside: false });
    assert.ok(prepared.ok, JSON.stringify(prepared));
    const { run, hooks, jobs, roles, entries, ruleOf } = prepared.value;
    assert.deepEqual(
      [[...run.keys()], hooks.length, [...jobs.keys()], roles],
      [["ticket.reply"], 1, ["ticket.remind"], ["agent"]],
    );
    assert.deepEqual(entries.entries.map(({ kind }) => kind).sort(), ["route", "service"]);
    // The restriction needs the attribute, so without that the app would not start.
    const { never, must } = ruleOf([{ kind: "system", roles: ["agent"] }], "ticket.read");
    assert.deepEqual([never, must.map(({ message }) => message)], [false, ["Not your team"]], folder);
  }
});

test("RFC 20 rules 11 and 17: the files are loaded by their path, after the plugins", async () => {
  const log = (name: string) =>
    `import { appendFileSync } from "node:fs"; appendFileSync(process.env.ORDER_LOG, "${name}\\n");`;
  const files = ["actions/a.ts", "actions/a/z.ts", "actions/B.mjs", "actions/b.js"];
  const app = await appWith({
    ...{ ...example, ...esModule },
    "app.config.json": { app: "helpdesk", plugins: ["mail"] },
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": { format: 1, key: "mail", module: "./index.js" },
    "node_modules/mail/index.js": `${log("mail")} export default { key: "mail" };`,
    ...Object.fromEntries(
      files.map((file, index) => [file, `${log(file)} export const x = ${action(`team.x${index}`)};`]),
    ),
  });
  process.env.ORDER_LOG = join(app, "log");
  try {
    const prepared = await prepareApp(app, {}, { outside: false });
    assert.ok(prepared.ok, JSON.stringify(prepared));
  } finally {
    delete process.env.ORDER_LOG;
  }
  assert.equal(
    readFileSync(join(app, "log"), "utf8"),
    "mail\nactions/B.mjs\nactions/a.ts\nactions/a/z.ts\nactions/b.js\n",
  );
});

test("RFC 20 rules 15 and 25: a problem of a definition names its file", async () => {
  const outcome = async (files: Record<string, string>) => {
    const prepared = await prepareApp(await appWith({ ...example, ...esModule, ...files }), {}, { outside: false });
    return prepared.ok ? [] : prepared.problems.map(({ code, where }) => [code, ...where]);
  };
  assert.deepEqual(
    await outcome({
      "actions/a.js": `export const n = 7; export const ok = ${action("ticket.reply")};`,
      "actions/reply.ts": `export const x = ${action("ticket.answer", 'writes: ["ticket", "nobody"]')};`,
    }),
    [
      ["action.unknown_write", "actions/reply.ts: ticket.answer: writes[1]"],
      ["app.unexpected_file", "actions/a.js"],
    ],
  );
});

test("RFC 20 rule 14: a folder actions that is a link or a file is refused, and nothing in it runs", async () => {
  const other = await appWith({ ...esModule, "x.js": 'process.env.ACTIONS_RAN = "yes";' });
  const linked = await appWith({ ...example, ...esModule });
  symlinkSync(other, join(linked, "actions"));
  for (const app of [linked, await appWith({ ...example, ...esModule, actions: "" })]) {
    const prepared = await prepareApp(app, {}, { outside: false });
    assert.deepEqual(prepared.ok ? [] : prepared.problems.map(({ code, where }) => [code, ...where]), [
      ["app.unexpected_file", "actions"],
    ]);
  }
  assert.equal(process.env.ACTIONS_RAN, undefined);
});

test("S-057.4 an error of the app's own code that contains a secret is not shown", async () => {
  const app = await appWith({
    ...{ ...example, ...esModule },
    "app.config.json": { app: "helpdesk", plugins: ["mail"], settings: { mail: { password: "env:MAIL_PASSWORD" } } },
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": {
      ...{ format: 1, key: "mail", module: "./index.js" },
      settings: { type: "object", properties: { password: { type: "string", secret: true } } },
    },
    "node_modules/mail/index.js": 'export default { key: "mail" };',
    "actions/reply.js": 'throw new Error("login with hunter2 failed");',
    "actions/send.js": 'throw new Error("no such server");',
  });
  const prepared = await prepareApp(await migrated(app), { ...address, MAIL_PASSWORD: "hunter2" });
  assert.deepEqual(prepared.ok ? [] : prepared.problems.map(({ message, where }) => [message, where[0]]), [
    ["The text of the error is left out, because it contains a secret.", "actions/reply.js"],
    ["the error says: no such server", "actions/send.js"],
  ]);
});

test("S-057.4 a name with a secret that a plugin takes back after it was compared is not shown", async () => {
  const later = (list: string, inManifest: unknown, inCode: object) => ({
    ...{ ...example, ...esModule },
    "app.config.json": { app: "helpdesk", plugins: ["mail"], settings: { mail: { password: "env:MAIL_PASSWORD" } } },
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": {
      ...{ format: 1, key: "mail", module: "./index.js", [list]: [inManifest] },
      settings: { type: "object", properties: { password: { type: "string", secret: true } } },
    },
    "node_modules/mail/index.js": `const ${list} = [${JSON.stringify(inCode)}]; export default { key: "mail", ${list} };
      globalThis.changePlugin = () => { ${list}.length = 0; };`,
    // The files of the app are loaded after the plugins were compared.
    "hooks/a.js": 'globalThis.changePlugin(); export const a = { kind: "hook", id: "app.a" };',
  });
  const hook = { id: "mail.hunter2", on: "ticket.close", at: "before" };
  for (const app of [later("actions", "ticket.hunter2", { name: "ticket.hunter2" }), later("hooks", hook, hook)]) {
    const prepared = await prepareApp(await migrated(await appWith(app)), { ...address, MAIL_PASSWORD: "hunter2" });
    assert.deepEqual(
      prepared.ok ? [] : prepared.problems.map(({ code, message, where }) => [code, message, ...where]),
      [["plugin.manifest_mismatch", "The text of the problem is left out, because it contains a secret.", "mail"]],
    );
  }
});
