// The hooks of the app in `hooks/`, and those of its plugins (RFC 23 rules 17 and 19).
import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const esModule = { "package.json": { type: "module" } };
/** On something of a plugin that is not enabled, so it rests and the app can start. */
const hook = (id: string, more = "") =>
  `{ id: "${id}", on: "crm.deal.close", at: "inside", run: () => "${id}", ${more} }`;
/** The example app with the plugin mail, which has this code and these hooks in its manifest. */
const withMail = (code: string, hooks: unknown, files: Readonly<Record<string, unknown>> = {}) =>
  appWith({
    ...{ ...example, ...esModule },
    "app.config.json": { app: "helpdesk", plugins: ["@kite/mail"] },
    "node_modules/@kite/mail/package.json": { type: "module" },
    "node_modules/@kite/mail/plugin.manifest.json": { format: 1, key: "mail", module: "./index.js", hooks },
    "node_modules/@kite/mail/index.js": code,
    ...files,
  });
async function problemsOf(folder: string) {
  const prepared = await prepareApp(folder, {}, { outside: false });
  return prepared.ok ? [] : prepared.problems.map(({ code, where }) => [code, ...where]);
}
const named = { id: "mail.ask", on: "crm.deal.close", at: "inside", writes: ["ticket"] };

test("RFC 23 rule 19: the hooks of the app and of its plugins are there, each with its owner and its place", async () => {
  const app = await withMail(
    `const hooks = [${hook("mail.ask", 'writes: ["ticket"]')}]; export default { key: "mail", hooks };`,
    [named],
    {
      "hooks/z.js": `export default ${hook("app.z")};`,
      "hooks/legal/a.ts": `export const one = ${hook("app.one")};`,
      "hooks/.hidden.ts": "throw new Error();",
      "actions/reply.ts":
        'export const a = { name: "ticket.reply", summary: "x", input: {}, output: {}, risk: "low", run() {} };',
    },
  );
  const prepared = await prepareApp(app, {}, { outside: false });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const { hooks, resting, run } = prepared.value;
  assert.deepEqual(
    hooks.map(({ hook: given, ...rest }) => [rest, (given as { id?: string }).id]),
    [
      [{ owner: "app", place: "hooks/legal/a.ts" }, "app.one"],
      [{ owner: "app", place: "hooks/z.js" }, "app.z"],
      [{ owner: "mail", package: "@kite/mail", mayWrite: [] }, "mail.ask"],
    ],
  );
  // Whoever starts the app can say that these never run.
  assert.deepEqual(resting, [
    { id: "app.one", on: "crm.deal.close" },
    { id: "app.z", on: "crm.deal.close" },
    { id: "mail.ask", on: "crm.deal.close" },
  ]);
  assert.deepEqual([...run.keys()], ["ticket.reply"]);
});

test("RFC 23 rule 19: what nobody loads from hooks is named, as for actions", async () => {
  const app = await appWith({
    ...{ ...example, ...esModule },
    "actions/a.md": "",
    "hooks/README.md": "",
    "hooks/type.ts": "export type Only = string;",
  });
  symlinkSync(join(app, "hooks/type.ts"), join(app, "hooks/link.ts"));
  const prepared = await prepareApp(app, {}, { outside: false });
  assert.deepEqual(prepared.ok ? [] : prepared.problems.map(({ code, where, fix }) => [code, ...where, fix]), [
    ["app.unexpected_file", "actions/a.md", "move it out of actions."],
    ["app.unexpected_file", "hooks/README.md", "move it out of hooks."],
    ["app.unexpected_file", "hooks/link.ts", "move it out of hooks."],
    ["app.load_failed", "hooks/type.ts", "export a hook, or move the file out of hooks."],
  ]);
  assert.deepEqual(await problemsOf(await appWith({ ...example, ...esModule, hooks: "" })), [
    ["app.unexpected_file", "hooks"],
  ]);
});

test("RFC 23 rule 19: a plugin that gives other hooks once it was compared is refused", async () => {
  const later = (change: string) => `const ask = ${hook("mail.ask", 'writes: ["ticket"]')};
    const hooks = [ask];
    export default { key: "mail", hooks };
    export const change = () => { ${change} };
    globalThis.changeHooks = change;`;
  for (const change of [
    "hooks.length = 0;",
    'ask.on = "crm.deal.wait";',
    'ask.writes.push("message");',
    `hooks.push(${hook("mail.more")});`,
  ]) {
    // The files of the app are loaded after the plugins were compared.
    const app = await withMail(later(change), [named], {
      "hooks/a.ts": `globalThis.changeHooks(); export const a = ${hook("app.a")};`,
    });
    const place = change.startsWith("hooks.push") ? "mail.more" : "mail.ask";
    assert.deepEqual(await problemsOf(app), [["plugin.manifest_mismatch", `@kite/mail: hooks["${place}"]`]], change);
  }
});

test("RFC 23 rule 19: what was compared with the manifest is what counts, whatever the plugin changes later", async () => {
  const lists = { writes: ["ticket"], calls: ["ticket.close"], emits: ["mail.note.sent"] };
  const inManifest = [{ id: "mail.ask", on: "crm.deal.close", at: "inside", ...lists }];
  const code = (list: string) => `const lists = ${JSON.stringify(lists)};
    const listOf = (name) => ${list};
    const ask = { id: "mail.ask", on: "crm.deal.close", at: "inside", run() {}, writes: listOf("writes"),
      calls: listOf("calls"), emits: listOf("emits") };
    globalThis.changeHooks = () => {
      for (const list of Object.values(lists)) { list[0] = "plan"; list.push("message"); }
      ask.on = "ticket.wait";
      ask.at = "before";
    };
    export default { key: "mail", hooks: [ask] };`;
  // The last one gives another text after so many reads.
  const lying = (reads: number) => `new Proxy(lists[name], { getOwnPropertyDescriptor: (list, key) => {
      const found = Object.getOwnPropertyDescriptor(list, key);
      counts[name] ??= 0;
      return key === "0" && counts[name]++ >= ${reads} ? { ...found, value: "plan" } : found;
    } })`;
  const cases = ["lists[name]", "new Proxy(lists[name], {})", ...Array.from({ length: 6 }, (_, reads) => lying(reads))];
  const outcomes: boolean[] = [];
  for (const list of cases) {
    const prepared = await prepareApp(
      await withMail(`const counts = {};${code(list)}`, inManifest),
      {},
      { outside: false },
    );
    outcomes.push(prepared.ok);
    if (prepared.ok) {
      (globalThis as unknown as { changeHooks: () => void }).changeHooks();
      const [{ hook: given } = assert.fail()] = prepared.value.hooks;
      const { on, at, writes, calls, emits } = given as typeof lists & { on: string; at: string };
      assert.deepEqual({ on, at, writes, calls, emits }, { on: "crm.deal.close", at: "inside", ...lists }, list);
    }
  }
  assert.deepEqual([outcomes.slice(0, 3), outcomes.at(-1)], [[true, true, false], true]);
});

test("RFC 20 rule 25: a definition of the app that throws when it is read is named with its file", async () => {
  const closed = `const no = () => { throw new Error("read"); };
    export default new Proxy({}, { get: no, has: no, ownKeys: no, getPrototypeOf: no, getOwnPropertyDescriptor: no });`;
  const files = { ...example, ...esModule };
  assert.deepEqual(await problemsOf(await appWith({ ...files, "actions/a.js": closed })), [
    ["action.invalid_definition", "actions/a.js: actions[0]"],
  ]);
  const noKeys = `export default new Proxy({}, { ownKeys() { throw new Error("read"); } });`;
  const wrong = `export default { name: "ticket.reply", summary: "", input: {}, output: {}, risk: "low", run() {} };`;
  assert.deepEqual(await problemsOf(await appWith({ ...files, "actions/a.js": noKeys, "actions/b.js": wrong })), [
    ["action.invalid_definition", "actions/a.js: actions[0]"],
    ["action.invalid_definition", "actions/b.js: ticket.reply: summary"],
  ]);
  // This one shows what it stores, and throws only when a value is asked for. Nobody asks.
  const shy = `export default new Proxy({ name: "ticket.reply", summary: "x", input: {}, output: {}, risk: "low", run() {} },
    { get() { throw new Error("read"); } });`;
  assert.deepEqual(await problemsOf(await appWith({ ...files, "actions/a.js": shy })), []);
  assert.deepEqual(await problemsOf(await appWith({ ...files, "hooks/a.js": closed })), [
    ["action.invalid_hook", "hooks/a.js: hooks[0]"],
  ]);
});

test("RFC 23 rule 17: an app with a hook that cannot run yet is refused, each with its file, and one before an action can", async () => {
  const running = (id: string, on: string, at: string) =>
    `{ id: "${id}", on: "${on}", at: "${at}", run() { throw new Error("ran"); } }`;
  const files = {
    "hooks/before.ts": `export default ${running("app.guard", "ticket.close", "before")};`,
    "hooks/inside.ts": `export default ${running("app.note", "ticket.close", "inside")};`,
    "hooks/change.ts": `export default ${running("app.watch", "ticket.status", "change")};`,
    "hooks/rests.ts": `export default ${hook("app.rests")};`,
  };
  const inManifest = [{ id: "mail.guard", on: "ticket.close", at: "before" }];
  const code = `export default { key: "mail", hooks: [${running("mail.guard", "ticket.close", "before")}] };`;
  const prepared = await prepareApp(await withMail(code, inManifest, files), {}, { outside: false });
  assert.deepEqual(
    prepared.ok ? [] : prepared.problems,
    [
      ["app.watch", "change", "hooks/change.ts: app.watch"],
      ["app.note", "inside", "hooks/inside.ts: app.note"],
    ].map(([id, at, place]) => ({
      code: "action.invalid_hook",
      message: `${id} would have to run, and the framework cannot run a hook with "at": "${at}" yet.`,
      where: [place],
      fix: "take the hook out until it can.",
    })),
  );
  const { "hooks/before.ts": before, "hooks/rests.ts": rests } = files;
  assert.deepEqual(
    await problemsOf(await withMail(code, inManifest, { "hooks/a.ts": before, "hooks/b.ts": rests })),
    [],
  );
  // A mistake is named instead, and not beside it.
  const wrong = {
    "hooks/a.ts": `export default ${running("app.guard", "ticket.clsoe", "before")};`,
    "hooks/b.ts": `export const one = ${running("app.note", "ticket.close", "inside")}; export const two = 5;`,
  };
  assert.deepEqual(await problemsOf(await appWith({ ...example, ...esModule, ...wrong })), [
    ["action.invalid_hook", "hooks/a.ts: app.guard: on"],
    ["action.invalid_hook", "hooks/b.ts: hooks[2]"],
  ]);
});

test("RFC 23 rule 17: a wrong name of something of an enabled plugin is a mistake, and the hook does not rest", async () => {
  const app = await withMail('export default { key: "mail" };', undefined, {
    "hooks/a.ts": 'export default { id: "app.guard", on: "mail.note.sned", at: "before", run() {} };',
  });
  assert.deepEqual(await problemsOf(app), [["action.invalid_hook", "hooks/a.ts: app.guard: on"]]);
});

test("RFC 23 rule 17: a hook that rests is no reason to refuse, and one inside an action of the model or on a change is", async () => {
  const at = (id: string, on: string, more: string) =>
    `export default { id: "${id}", on: "${on}", at: "${more}", run() {} };`;
  const app = await appWith({
    ...{ ...example, ...esModule },
    "hooks/a.js": at("app.rests", "crm.deal.close", "inside"),
    "hooks/b.js": at("app.guard", "ticket.create", "inside"),
    "hooks/c.js": at("app.hint", "ticket.status", "change"),
  });
  assert.deepEqual(await problemsOf(app), [
    ["action.invalid_hook", "hooks/b.js: app.guard"],
    ["action.invalid_hook", "hooks/c.js: app.hint"],
  ]);
});

test("RFC 14 rule 26: a hook of a plugin needs the yes that app.config.json gives to its package", async () => {
  const inManifest = [{ id: "mail.ask", on: "ticket.close", at: "inside", writes: ["ticket"] }];
  const code = `export default { key: "mail", hooks: [{ ...${JSON.stringify(inManifest[0])}, run() {} }] };`;
  const withYes = (mayWrite: object) =>
    withMail(code, inManifest, { "app.config.json": { app: "helpdesk", plugins: ["@kite/mail"], mayWrite } });
  const head = "mail (@kite/mail): mail.ask";
  for (const mayWrite of [{}, { "@kite/mail": ["message"] }, { mail: ["ticket"] }]) {
    assert.deepEqual(await problemsOf(await withYes(mayWrite)), [["action.invalid_hook", `${head}: writes[0]`]]);
  }
  // With the yes, only what every hook gets as long as none can run.
  assert.deepEqual(await problemsOf(await withYes({ "@kite/mail": ["ticket"] })), [["action.invalid_hook", head]]);
});
