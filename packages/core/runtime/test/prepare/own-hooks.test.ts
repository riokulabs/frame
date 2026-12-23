// The hooks of the app in `hooks/`, and those of its plugins (RFC 23 rule 19).
import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const esModule = { "package.json": { type: "module" } };
const hook = (id: string, more = "") =>
  `{ id: "${id}", on: "ticket.close", at: "inside", run: () => "${id}", ${more} }`;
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
  const prepared = await prepareApp(folder, {});
  return prepared.ok ? [] : prepared.problems.map(({ code, where }) => [code, ...where]);
}
const named = { id: "mail.ask", on: "ticket.close", at: "inside", writes: ["ticket"] };

test("RFC 23 rule 19: the hooks of the app and of its plugins are there, each with its owner and its place", async () => {
  const app = await withMail(
    `const hooks = [${hook("mail.ask", 'writes: ["ticket"]')}]; export default { key: "mail", hooks };`,
    [named],
    {
      "hooks/z.js": `export default ${hook("app.z")};`,
      "hooks/legal/a.ts": `export const one = ${hook("app.one")}; export const two = 5;`,
      "hooks/.hidden.ts": "throw new Error();",
      "actions/reply.ts":
        'export const a = { name: "ticket.reply", summary: "x", input: {}, output: {}, risk: "low", run() {} };',
    },
  );
  const prepared = await prepareApp(app, {});
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const { hooks, run } = prepared.value;
  // A hook with a mistake is here too: only the runner refuses it, with all the others.
  assert.deepEqual(
    hooks.map(({ hook: given, ...rest }) => [rest, (given as { id?: string }).id]),
    [
      [{ owner: "app", place: "hooks/legal/a.ts" }, "app.one"],
      [{ owner: "app", place: "hooks/legal/a.ts" }, undefined],
      [{ owner: "app", place: "hooks/z.js" }, "app.z"],
      [{ owner: "mail", package: "@kite/mail" }, "mail.ask"],
    ],
  );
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
  const prepared = await prepareApp(app, {});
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
    'ask.on = "ticket.wait";',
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
  const inManifest = [{ id: "mail.ask", on: "ticket.close", at: "inside", ...lists }];
  const code = (list: string) => `const lists = ${JSON.stringify(lists)};
    const listOf = (name) => ${list};
    const ask = { id: "mail.ask", on: "ticket.close", at: "inside", run() {}, writes: listOf("writes"),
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
    const prepared = await prepareApp(await withMail(`const counts = {};${code(list)}`, inManifest), {});
    outcomes.push(prepared.ok);
    if (prepared.ok) {
      (globalThis as unknown as { changeHooks: () => void }).changeHooks();
      const [{ hook: given } = assert.fail()] = prepared.value.hooks;
      const { on, at, writes, calls, emits } = given as typeof lists & { on: string; at: string };
      assert.deepEqual({ on, at, writes, calls, emits }, { on: "ticket.close", at: "inside", ...lists }, list);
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
  const prepared = await prepareApp(await appWith({ ...files, "hooks/a.js": closed }), {});
  assert.ok(prepared.ok, JSON.stringify(prepared));
  // Only the runner looks into it, and names this place.
  assert.deepEqual(prepared.value.hooks, [{ owner: "app", place: "hooks/a.js", hook: undefined }]);
});
