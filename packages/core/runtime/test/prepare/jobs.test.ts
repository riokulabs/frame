// The jobs of an app and of its plugins, from their files to the prepared app.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const contracts = join(import.meta.dirname, "../../../contracts");
const imports = 'import { defineAction, defineJob, defineRole } from "@unpublished/contracts";';
const job = (name: string) =>
  `defineJob("${name}", { summary: "Tells", input: {}, async run() { return "${name}"; } })`;
const action = (name: string, later: readonly string[]) =>
  `defineAction("${name}", { summary: "x", input: {}, output: {}, risk: "low", later: ${JSON.stringify(later)}, async run() { return {}; } })`;

/** The example app with these files, and the plugin `mail`, if `plugin` says which jobs and actions its code has. */
async function prepare(
  files: Readonly<Record<string, string>>,
  plugin?: { manifest: object; code: string; schema?: Readonly<Record<string, object>> },
  schema: Readonly<Record<string, object>> = {},
) {
  const folder = "node_modules/mail";
  const note = {
    format: 1,
    id: "col_note",
    name: "mail.note",
    plural: "notes",
    scope: "workspace",
    fields: [{ id: "fld_text", name: "text", type: "text" }],
  };
  const ofPlugin = plugin && {
    [`${folder}/package.json`]: { type: "module" },
    [`${folder}/plugin.manifest.json`]: {
      format: 1,
      key: "mail",
      module: "./index.js",
      schema: ["mail.note"],
      ...plugin.manifest,
    },
    [`${folder}/index.js`]: `${imports}\nexport default { key: "mail", ${plugin.code} };`,
    [`${folder}/schema/note.json`]: note,
    ...Object.fromEntries(Object.entries(plugin.schema ?? {}).map(([file, one]) => [`${folder}/schema/${file}`, one])),
  };
  const own = Object.entries(files).map(([file, text]) => [file, `${imports}\n${text}`]);
  const app = await appWith({
    ...example,
    "package.json": { type: "module" },
    ...Object.fromEntries(own),
    ...schema,
    ...ofPlugin,
    ...(plugin && { "app.config.json": { app: "helpdesk", plugins: ["mail"] } }),
  });
  mkdirSync(join(app, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(contracts, join(app, "node_modules/@unpublished/contracts"));
  return prepareApp(app, {}, { outside: false });
}
type Outcome = Awaited<ReturnType<typeof prepare>>;
const problemsOf = (outcome: Outcome) =>
  outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, ...where]);

/** A collection whose records each take one of another collection, so that nobody else gets it. */
const taking = (name: string, thing: string, target = thing) => ({
  ...{ format: 1, id: `col_${name.split(".").at(-1)}`, name, plural: `${name.split(".").at(-1)}s`, scope: "workspace" },
  fields: [{ id: `fld_${thing}`, name: thing, type: "relation", target, required: true, personal: false }],
  takes: [{ id: `tak_${thing}`, thing }],
});
const thingOf = (name: string) => ({
  ...{ format: 1, id: `col_${name.split(".").at(-1)}`, name, plural: `${name.split(".").at(-1)}s`, scope: "workspace" },
  fields: [{ id: "fld_name", name: "name", type: "string", personal: false }],
});

test("work for later and `takes`, which nothing does yet, stop the start, all in one run and each with its file", async () => {
  // Whoever ran one of these would end the test.
  const lost = (name: string) => job(name).replace("return", 'throw new Error("it ran"); return');
  const code = {
    "jobs/mail.ts": `export const confirm = ${lost("ticket.confirm")}; export const remind = ${lost("ticket.remind")};`,
    "actions/a.ts": `export const finish = ${action("ticket.finish", ["ticket.confirm"])};`,
    "routes/a.ts": `import { route } from "@unpublished/contracts"; export const bill = route("POST /bill", {
      action: "ticket.bill", writes: ["ticket"], later: ["ticket.confirm"], handle: () => "" });`,
  };
  const plugin = {
    manifest: {
      jobs: ["mail.note.send"],
      actions: ["mail.note.queue"],
      schema: ["mail.note", "mail.box", "mail.letter"],
    },
    code: `contributes: [${lost("mail.note.send")}, ${action("mail.note.queue", ["mail.note.send"])}]`,
    schema: { "box.json": thingOf("mail.box"), "letter.json": taking("mail.letter", "box", "mail.box") },
  };
  const outcome = await prepare(code, plugin, {
    ...{ "schema/room.json": thingOf("room"), "schema/booking.json": taking("booking", "room") },
  });
  assert.ok(!outcome.ok);
  const found = outcome.problems.map(({ code: name, where }) => [name, ...where]);
  assert.deepEqual(found.toSorted(), [
    ["action.invalid_definition", "actions/a.ts: ticket.finish"],
    ["action.invalid_definition", "mail (mail): mail.note.queue"],
    ["job.invalid_definition", "jobs/mail.ts: ticket.confirm"],
    ["job.invalid_definition", "jobs/mail.ts: ticket.remind"],
    ["job.invalid_definition", "mail (mail): mail.note.send"],
    ["route.invalid", "routes/a.ts: ticket.bill"],
    ["schema.invalid_value", { file: "schema/booking.json", place: "takes" }],
    ["schema.invalid_value", { plugin: "mail", file: "schema/letter.json", place: "takes" }],
  ]);
  for (const { message, fix } of outcome.problems) {
    assert.match(message, /not possible yet/u);
    assert.match(fix, /take /u);
  }
  // An action without `later` and a schema without `takes` are as before.
  const without = await prepare({ "actions/a.ts": `export const finish = ${action("ticket.finish", [])};` });
  assert.ok(without.ok, JSON.stringify(without));
});

test("(S) every wrong job and every wrong entry in `later` is reported in one run", async () => {
  const outcome = await prepare(
    {
      "jobs/a.ts": `export const a = ${job("ticket.confirm")}; export const b = ${job("mail.note.steal")};`,
      "jobs/b.ts": `export const a = ${job("ticket.confirm")}; export const wrong = 1;`,
      "actions/a.ts": `export const finish = ${action("ticket.finish", ["ticket.confrim", "mail.note.send"])};`,
    },
    {
      manifest: { jobs: ["mail.note.send"], actions: ["mail.note.queue"] },
      code: `contributes: [${job("mail.note.send")}, ${action("mail.note.queue", ["ticket.confirm"])}]`,
    },
  );
  assert.deepEqual(problemsOf(outcome), [
    ["job.unknown", "actions/a.ts: ticket.finish: later[0]"],
    ["action.write_not_allowed", "actions/a.ts: ticket.finish: later[1]"],
    ["action.write_not_allowed", "mail (mail): mail.note.queue: later[0]"],
    ["job.duplicate_name", "jobs/a.ts: ticket.confirm: name", "jobs/b.ts: ticket.confirm: name"],
    ["job.invalid_definition", "jobs/a.ts: jobs[1]: name"],
    ["app.unexpected_file", "jobs/b.ts"],
  ]);
});

test("a plugin whose manifest and code name different jobs does not start", async () => {
  const other = { manifest: { jobs: ["mail.note.send"] }, code: `contributes: [${job("mail.note.sort")}]` };
  assert.deepEqual(problemsOf(await prepare({}, other)), [
    ["plugin.manifest_mismatch", 'mail: jobs["mail.note.send"]'],
    ["plugin.manifest_mismatch", 'mail: jobs["mail.note.sort"]'],
  ]);
});

test("a job that no file exports is reported, and so is a file that exports nothing", async () => {
  const lost = await prepare({ "jobs/a.ts": `export const a = ${job("ticket.confirm")}; ${job("ticket.remind")};` });
  assert.deepEqual(problemsOf(lost), [["job.invalid_definition", "jobs/a.ts"]]);
  assert.match(JSON.stringify(lost), /defines the job \\"ticket.remind\\", and no file exports it/);
  const empty = await prepare({ "jobs/a.ts": "export {};" });
  assert.match(JSON.stringify(empty), /export a job, or move the file out of jobs\./);
});
