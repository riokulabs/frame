import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCatalog } from "@unpublished/actions";
import { inWords } from "@unpublished/kernel";
import { prepareApp, readModel } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const mail = (manifest: object) => ({
  "node_modules/mail/package.json": { type: "module" },
  "node_modules/mail/index.js": 'export default { key: "mail" };',
  "node_modules/mail/plugin.manifest.json": { format: 1, key: "mail", module: "./index.js", ...manifest },
});
const withMail = { app: "helpdesk", plugins: ["mail"] };

async function printed(files: Record<string, unknown>): Promise<string> {
  const prepared = await prepareApp(await appWith({ ...example, ...files }), {});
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
  };
  assert.deepEqual(texts, {
    app: `error plugin.invalid_manifest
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
  });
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
