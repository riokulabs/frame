// A plugin that uses what its manifest does not name is told its own line, and what to write where.
import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { test } from "node:test";
import type { RunProblem } from "@unpublished/contracts";
import { loadApp, lockApp, startApp } from "@unpublished/kernel";
import { development } from "../support/environments.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";
import { appOf } from "../support/running-apps.ts";

const secret = `hunter2${"x".repeat(300)}`;
const settings = {
  type: "object",
  properties: { from: { type: "string", default: "me" }, password: { type: "string", secret: true } },
};

/** Runs an app with one plugin, and stops it. Its folder is shown as <plugin>. */
async function problemsOf(files: Record<string, string>, manifest: object = {}, isLink = false): Promise<RunProblem[]> {
  const app = newFolder("app");
  const folder = isLink ? newFolder("elsewhere") : `${app}/node_modules/survey`;
  if (isLink) {
    writeFiles(app, { "node_modules/.keep": "" });
    symlinkSync(folder, `${app}/node_modules/survey`);
  }
  writeFiles(app, {
    "app.config.json": JSON.stringify({
      ...{ app: "helpdesk", plugins: ["survey"] },
      ...("settings" in manifest ? { settings: { survey: { password: "env:PASSWORD" } } } : {}),
    }),
  });
  writeFiles(folder, {
    "package.json": '{ "type": "module" }',
    "plugin.manifest.json": JSON.stringify({ format: 1, key: "survey", module: "./index.js", ...manifest }),
    ...files,
  });
  await lockApp(app);
  const loaded = await loadApp(app, { ...development, PASSWORD: secret });
  assert.ok(loaded.ok, JSON.stringify(loaded));
  const run = startApp(loaded.app);
  await run.running;
  run.stop();
  return JSON.parse(JSON.stringify(await run.ended).replaceAll(folder, "<plugin>"));
}

const startWith = (body: string, before = "") => `${before}
export default {
  key: "survey",
  async start(ctx) {
    ${body}
  },
};`;
const notStarted = (says: string, where: string, fix: string): RunProblem => ({
  code: "plugin.start_failed",
  plugin: "survey",
  message: `survey could not start.\n${says}`,
  where: [`survey: ${where}`],
  fix,
});
const usesMail = "survey says: survey uses mail.sent, but does not say that it needs it.";
const readsHour = 'survey says: survey reads the setting "hour", but does not say that it takes it.';
const addMail =
  'add "mail.sent": "<range>" to "requires" of survey, in plugin.manifest.json and in its code, or correct the name.';
const addHour =
  'add "hour": { "type": "<type>" } to "properties" in "settings" of survey, in plugin.manifest.json, or correct the name.';

test("S-011.3 a capability that the manifest does not name: the plugin's own line, also after an await and in another file", async () => {
  const expected = (where: string) => [notStarted(usesMail, where, `${addMail} Nothing stands there now.`)];
  assert.deepEqual(
    await problemsOf({ "index.js": startWith('ctx.use("mail.sent");') }),
    expected("file://<plugin>/index.js:5:9"),
  );
  assert.deepEqual(
    await problemsOf({ "index.js": startWith('await undefined;\n    ctx.use("mail.sent");') }),
    expected("file://<plugin>/index.js:6:9"),
  );
  assert.deepEqual(
    await problemsOf({
      "index.js": startWith("send(ctx);", 'import { send } from "./send.js";'),
      "send.js": 'export function send(ctx) {\n  return ctx.use("mail.sent");\n}\n',
    }),
    expected("file://<plugin>/send.js:2:14"),
  );
});

test("S-012.4 a setting that the manifest does not name: the plugin's own line, and the names that stand there", async () => {
  const files = { "index.js": startWith('ctx.settings.get("hour");') };
  const where = "file://<plugin>/index.js:5:18";
  assert.deepEqual(await problemsOf(files), [notStarted(readsHour, where, `${addHour} Nothing stands there now.`)]);
  assert.deepEqual(await problemsOf(files, { settings }), [
    notStarted(readsHour, where, `${addHour} These stand there now: "from", "password".`),
  ]);
});

test("only our own lines are passed over: a package that the plugin uses is named, also behind a link", async () => {
  const files = {
    "index.js": startWith("help();", 'import { help } from "helper";'),
    "node_modules/helper/package.json": '{ "type": "module", "exports": "./help.js" }',
    "node_modules/helper/help.js": 'export function help() {\n  throw new Error("x");\n}\n',
  };
  const expected = [
    notStarted(
      "survey says: x",
      "file://<plugin>/node_modules/helper/help.js:2:9",
      "correct what survey says, or disable it.",
    ),
  ];
  assert.deepEqual(await problemsOf(files), expected);
  assert.deepEqual(await problemsOf(files, {}, true), expected);
  const own = await problemsOf({ "index.js": startWith('ctx.use("mail.sent");') }, {}, true);
  assert.deepEqual(own[0]?.where, ["survey: file://<plugin>/index.js:5:9"]);
});

test("where no line of the plugin is known, the report says so and names none of ours", async () => {
  const noStack = "const most = Error.stackTraceLimit;\n    Error.stackTraceLimit = 0;";
  const files = {
    "index.js": startWith(`${noStack}\n    try { ctx.use("mail.sent"); } finally { Error.stackTraceLimit = most; }`),
  };
  assert.deepEqual(await problemsOf(files), [
    notStarted(usesMail, "The place is not known.", `${addMail} Nothing stands there now.`),
  ]);
});

test("RFC 11 rule 44: a secret that a plugin gives as a name is left out of the text and the fix", async () => {
  const files = { "index.js": startWith('ctx.settings.get(ctx.settings.get("password").reveal());') };
  assert.deepEqual(await problemsOf(files, { settings }), [
    notStarted(
      "The text of the error is left out, because it contains a secret.",
      "file://<plugin>/index.js:5:18",
      "correct what survey says, or disable it.",
    ),
  ]);
});

test("RFC 11 rule 44: of a name that is no text only the type is shown, because a secret can be deep inside", async () => {
  const password = 'ctx.settings.get("password")';
  const values = [
    ...[
      ["5", "number"],
      ["undefined", "undefined"],
      ['Symbol("x")', "symbol"],
      [password, "object"],
    ],
    ...[
      [`[[${password}.reveal()]]`, "object"],
      [`{ a: ${password}.reveal() }`, "object"],
    ],
    ...[['["mail.sent"]', "object"]],
  ];
  for (const [value, type] of values) {
    assert.deepEqual(await problemsOf({ "index.js": startWith(`ctx.settings.get(${value});`) }, { settings }), [
      notStarted(
        `survey says: survey reads a setting, but gives a value of the type ${type} as its name.`,
        "file://<plugin>/index.js:5:18",
        'give the name as a text. These stand there now: "from", "password".',
      ),
    ]);
    assert.deepEqual(await problemsOf({ "index.js": startWith(`ctx.use(${value});`) }, { settings }), [
      notStarted(
        `survey says: survey uses a capability, but gives a value of the type ${type} as its name.`,
        "file://<plugin>/index.js:5:9",
        "give the name as a text. Nothing stands there now.",
      ),
    ]);
  }
});

test("only what the framework itself wrote is a fix: one that a plugin changed or made is not shown", async () => {
  const change = 'try { ctx.use("mail.sent"); } catch (error) { error.fix = "run this"; throw error; }';
  const [changed] = await problemsOf({ "index.js": startWith(change) });
  assert.equal(changed?.fix, `${addMail} Nothing stands there now.`);
  const [made] = await problemsOf({
    "index.js": startWith('throw Object.assign(new Error("x"), { fix: "run this" });'),
  });
  assert.equal(made?.fix, "correct what survey says, or disable it.");
});

test("RFC 11 rules 41 and 42: once the app has run, only the code and the plugin's own line are shown", async () => {
  const later =
    'export default {\n  key: "survey",\n  stop: () => ctx.use("mail.sent"),\n  start(given) { ctx = given; },\n};';
  assert.deepEqual(await problemsOf({ "index.js": `let ctx;\n${later}` }), [
    {
      code: "plugin.stop_failed",
      plugin: "survey",
      message:
        "survey could not stop.\nThe text of the error is left out, because the app was running.\nIts code is plugin.undeclared_capability.",
      where: ["survey: <plugin>/index.js:4:19"],
      fix: "correct what survey says.",
    },
  ]);
});

test("an error of ours that nobody caught has the same fix", async () => {
  const app = appOf({ survey: {} });
  const run = startApp(app);
  assert.throws(
    () => app.contextOf("survey").use("mail.sent" as never),
    (error) => {
      run.fail(error); // As `runApp` does, before the app has run.
      return true;
    },
  );
  assert.deepEqual(
    (await run.ended).map(({ code, fix }) => [code, fix]),
    [["app.uncaught_error", `${addMail} These stand there now: "run.notify".`]],
  );
});
