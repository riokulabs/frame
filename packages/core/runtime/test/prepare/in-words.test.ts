import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeCatalog } from "@unpublished/actions";
import { inWords, startApp, warningInWords } from "@unpublished/kernel";
import { prepareApp, readModel } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const mail = (manifest: object) => ({
  "node_modules/mail/package.json": { type: "module" },
  "node_modules/mail/index.js": 'export default { key: "mail" };',
  "node_modules/mail/plugin.manifest.json": { format: 1, key: "mail", module: "./index.js", ...manifest },
});
const withMail = { app: "helpdesk", plugins: ["mail"] };

async function printed(files: Record<string, unknown>): Promise<string> {
  const prepared = await prepareApp(await migrated(await appWith({ ...example, ...files })), address);
  return prepared.ok ? "" : prepared.problems.map(inWords).join("");
}

test("S-014.3 the problems of every step are printed whole", async () => {
  const setting = { type: "object", properties: { from: { type: "string" } }, required: ["from"] };
  const texts = {
    app: await printed({ "app.config.json": withMail }),
    schema: await printed({
      "schema/a\u001b[31m.json": "{",
      "schema/team.json": { ...example["schema/sales/team.json"], id: "x" },
    }),
    plugin: await printed({ "app.config.json": withMail, ...mail({}), "node_modules/mail/schema/a.json": "{" }),
    setting: await printed({ "app.config.json": withMail, ...mail({ settings: setting }) }),
    config: await printed({ "app.config.json": { app: "helpdesk", plugins: "mail" } }),
    resolution: await printed({ "app.config.json": withMail, ...mail({ requires: { "comm.notify": "^1.0" } }) }),
    loading: await printed({ "app.config.json": withMail, ...mail({}), "node_modules/mail/index.js": "throw 'no';" }),
    twoPlaces: await printed({ "schema/again.json": example["schema/ticket.json"] }),
  };
  assert.deepEqual(texts, {
    app: `error plugin.not_installed
  mail is not among the installed packages.
  Where: app: plugins
  Fix: install mail, or take it out of the plugins.
`,
    schema: `error schema.invalid_json
  Line 1 is not JSON.
  Where: schema/"a\\u001b[31m.json"
  Fix: repair that line.
error schema.invalid_value
  "x" cannot be an ID here. It has to be "col_" and then small letters, digits and underscores, with at most 64 characters in all.
  Where: schema/team.json: id
  Fix: write such an ID.
`,
    plugin: `error schema.invalid_json
  Line 1 is not JSON.
  Where: mail: schema/a.json
  Fix: repair that line.
`,
    setting: `error settings.missing
  mail needs the setting "from", and it has no value.
  Where: app.config.json: settings["mail"]["from"]
  Fix: write it there, or in the variable APP__MAIL__FROM.
`,
    config: `error app.invalid_config
  A list of the names of packages belongs here. This is a text.
  Where: app.config.json: plugins
  Fix: write a list, such as ["mail-a"].
`,
    resolution: `error plugin.missing_capability
  comm.notify has no provider.
  No enabled plugin provides it.
  Needed by: mail ^1.0
  Where: mail: requires["comm.notify"]
  Fix: enable a plugin that provides comm.notify, or disable those that need it: mail.
`,
    loading: `error plugin.load_failed
  mail says: no
  Where: mail: ./index.js
  Fix: if a package is missing, install it. Otherwise correct the code if the plugin is yours, or tell its author.
`,
    twoPlaces: `error schema.duplicate_id
  schema/again.json and schema/ticket.json have the same ID, col_ticket, and the same name, "ticket".
  Where: schema/again.json: id, schema/ticket.json: id
  Fix: give the newer one an ID, a name and a plural of its own, and each of its fields a new ID.
`,
  });
});

test("a changed lock file, a running app and a warning are printed whole", async () => {
  const app = await appWith({ ...example, "app.config.json": withMail, ...mail({}) });
  const prepared = await prepareApp(app, {}, { outside: false });
  assert.ok(prepared.ok);
  const run = startApp({
    ...prepared.value.app,
    plugins: prepared.value.app.plugins.map((plugin) => ({
      ...plugin,
      code: {
        ...plugin.code,
        start: () => {
          throw "no";
        },
      },
    })),
  });
  writeFileSync(
    join(app, "node_modules/mail/plugin.manifest.json"),
    JSON.stringify({ format: 1, key: "mail", module: "./other.js" }),
  );
  const changed = await prepareApp(app, {}, { outside: false });
  assert.deepEqual(
    {
      running: (await run.ended).map(inWords).join(""),
      lock: changed.ok ? "" : changed.problems.map(inWords).join(""),
      warning: prepared.value.warnings.map(warningInWords).join(""),
    },
    {
      running: `error plugin.start_failed
  mail could not start.
  mail says: no
  Where: mail
  Fix: correct what mail says, or disable it.
`,
      lock: `error app.lock_mismatch
  The app is not what its lock file records.
  mail: module was "./index.js", is "./other.js"
  Where: plugins.lock.json
  Fix: if you want this, lock the app and commit the file. Otherwise install what it records.
`,
      warning: `warning schema.personal_not_set
  "ticket" does not say whether it holds data about a person. Until it does, it is treated as if it did.
  Where: schema/message.json: fields[0]
  Fix: write "personal": true or "personal": false.
warning access.unused_action
  No role allows these actions, so nobody can use them: ticket.close, ticket.reopen, ticket.wait.
  Where: schema/ticket.json
  Fix: give a role a grant for each, such as allow("ticket.close"), or remove it.
`,
    },
  );
});

test("a problem of an action is printed whole", async () => {
  const read = await readModel(await appWith(example));
  assert.ok(read.ok);
  const catalog = makeCatalog(read.value.model, [{ owner: "app", definitions: [5] }]);
  assert.equal(
    catalog.ok ? "" : catalog.problems.map(inWords).join(""),
    `error action.invalid_definition
  The definition has a wrong form.
  Where: app: actions[0]
  Fix: write what defineAction gives.
`,
  );
});
