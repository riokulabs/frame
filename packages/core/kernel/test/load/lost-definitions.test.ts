// A hook or an action that a plugin defines and does not hand over (RFC 20 rule 15, for plugins).
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { loadPlugins } from "../../src/load/load-plugins.ts";
import { plugin, root, type TestPlugin } from "../support/plugin-folders.ts";

mkdirSync(join(root, "node_modules/@unpublished"), { recursive: true });
symlinkSync(join(import.meta.dirname, "../../../contracts"), join(root, "node_modules/@unpublished/contracts"));
const imports = 'import { defineAction, defineHook, defineRestriction } from "@unpublished/contracts";';
const hook = (id: string) => `defineHook("${id}", { on: "ticket.close", at: "inside", async run() {} })`;
const action = (name: string) =>
  `defineAction("${name}", { summary: "x", input: {}, output: {}, risk: "low", async run() { return {}; } })`;

function made(code: string, name = "survey", more: object = {}): TestPlugin {
  const one = plugin(`${imports}\n${code}`, name);
  return { ...one, manifest: { ...one.manifest, ...more } };
}
async function problemsOf(plugins: TestPlugin[], secret = "hunter2") {
  const outcome = await loadPlugins(plugins, (text) => text.includes(secret));
  return outcome.ok ? [] : outcome.problems;
}
const hooks = [{ id: "survey.ask", on: "ticket.close", at: "inside" as const }];

test("RFC 20 rule 15: a hook or action that is in no list of the plugin is named, with its file", async () => {
  const lost = (kind: string, which: string) => ({
    ...{ code: "plugin.manifest_mismatch", plugins: ["survey"], where: ["survey: ./index.js"] },
    message: `The code of survey defines the ${kind}${which}, and does not hand it over. It would have no effect.`,
    fix: `if the plugin is yours, add it to the list "${kind}s" of its code, or take it out. Otherwise tell its author.`,
  });
  const code = `const ask = ${hook("survey.ask")}; ${hook("survey.guard")}; export const send = ${action("survey.send")};
    ${hook("survey.hunter2")}; export default { key: "survey", hooks: [ask, ask], actions: [${action("survey.count")}] };`;
  assert.deepEqual(await problemsOf([made(code, "survey", { hooks, actions: ["survey.count"] })]), [
    lost("hook", ' "survey.guard"'),
    lost("action", ' "survey.send"'),
    lost("hook", ""),
  ]);
});

test("(S) a plugin that makes a restriction does not start, because only the app says who may do what", async () => {
  const code = `defineRestriction("ticket.read", { must: () => {}, message: "No" }); export default { key: "survey" };`;
  assert.deepEqual(
    (await problemsOf([made(code)])).map(({ message, fix }) => [message, fix]),
    [
      [
        'The code of survey defines the restriction "ticket.read", and does not hand it over. It would have no effect.',
        "a plugin cannot bring a restriction. If the plugin is yours, take it out. Otherwise tell its author.",
      ],
    ],
  );
});

test("RFC 20 rule 15: a hook that another plugin hands over is not lost, whoever loads it first", async () => {
  const other = made(`export default { key: "survey", hooks: [${hook("survey.ask")}] };`, "survey", { hooks });
  const first = made(`import "${join(other.folder, "index.js")}"; export default { key: "survey" };`, "a-first");
  assert.deepEqual(await problemsOf([first, other]), []);
});

test("RFC 9 rule 30: while the code of one plugin cannot be loaded, nothing counts as lost", async () => {
  const wrong = plugin("export default 5;", "wrong");
  const problems = await problemsOf([made(`${hook("survey.ask")}; export default { key: "survey" };`), wrong]);
  assert.deepEqual(
    problems.map(({ code, plugins }) => [code, ...plugins]),
    [["plugin.load_failed", "wrong"]],
  );
});
