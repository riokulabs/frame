// Whoever prepares an app hears of each step, each plugin and each file before it runs (RFC 26 rules 23 and 24).
import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const pluginOf = (name: string, code: string) => ({
  [`node_modules/${name}/package.json`]: { type: "module" },
  [`node_modules/${name}/plugin.manifest.json`]: { format: 1, key: name, module: "./index.js" },
  [`node_modules/${name}/index.js`]: code,
});
const files = {
  ...{ ...example, "package.json": { type: "module" } },
  "app.config.json": { app: "helpdesk", plugins: ["mail", "chat"] },
};
/** Says in the same list that it runs. */
const says = (name: string) => `globalThis.told?.push("${name} runs");`;

/** All that was told, in its order, and what the code of the app said in between. */
async function toldBy(app: string): Promise<string[]> {
  const told: string[] = [];
  Object.assign(globalThis, { told });
  await prepareApp(
    app,
    {},
    {
      outside: false,
      onStep: (step, problems) => {
        told.push(problems === undefined ? step : [step, "done", ...problems.map(({ code }) => code)].join(" "));
      },
      onLoad: (next) => {
        told.push("plugin" in next ? `plugin ${next.plugin}` : `file ${next.file}`);
      },
    },
  );
  Reflect.deleteProperty(globalThis, "told");
  return told;
}

test("RFC 26 rules 23 and 24: each step, each plugin and each file is told before it runs", async () => {
  const action =
    'export const a = { kind: "action", name: "ticket.reply", summary: "x", input: {}, output: {}, risk: "low", run() {} };';
  const app = await appWith({
    ...files,
    ...pluginOf("mail", `${says("mail")} export default { key: "mail" };`),
    ...pluginOf("chat", `${says("chat")} export default { key: "chat" };`),
    "actions/reply.js": `${says("reply")} ${action}`,
  });
  assert.deepEqual(await toldBy(app), [
    ...["app", "app done", "schema", "schema done", "migrations", "migrations done"],
    ...["plugins", "plugin chat", "chat runs", "plugin mail", "mail runs", "plugins done"],
    ...["code", "file actions/reply.js", "reply runs", "code done"],
    ...["tables", "tables done", "actions", "actions done", "access", "access done"],
  ]);
});

test("RFC 26 rule 24: a step tells its problems when it is over, and one that cannot run is not told", async () => {
  const app = await appWith({
    ...{ ...files, "schema/ticket.json": "[]" },
    ...pluginOf("mail", "export default 7;"),
    ...pluginOf("chat", 'export default { key: "chat" };'),
    "actions/reply.js": "export {};",
  });
  assert.deepEqual(await toldBy(app), [
    ...["app", "app done", "schema", "schema done schema.invalid_value"],
    ...["plugins", "plugin chat", "plugin mail", "plugins done plugin.load_failed"],
    ...["code", "file actions/reply.js", "code done app.load_failed"],
  ]);
  const wrong = await appWith({ ...example, "app.config.json": { app: "helpdesk", plugins: [], unknown: true } });
  assert.deepEqual(await toldBy(wrong), ["app", "app done app.invalid_config"]);
});
