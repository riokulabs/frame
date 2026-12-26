// The jobs of an app and of its plugins, from their files to the prepared app.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const contracts = join(import.meta.dirname, "../../../contracts");
const imports = 'import { defineAction, defineRole, id, job } from "@unpublished/contracts";';
const job = (name: string) => `job("${name}", { async run() { return "${name}"; } })`;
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

test("each export of a file in jobs/ is a job, and those of a plugin stand beside them", async () => {
  const outcome = await prepare(
    {
      "jobs/mail.ts": `export const confirm = ${job("ticket.confirm")}; export const remind = ${job("ticket.remind")};`,
      "jobs/later/clean.ts": `export default ${job("trash.empty")};`,
      "actions/a.ts": `export const finish = ${action("ticket.finish", ["ticket.confirm"])};`,
      // An action and a job may have the same name.
      "actions/b.ts": `export const confirm = ${action("ticket.confirm", [])};`,
    },
    {
      manifest: { jobs: ["mail.note.send"], actions: ["mail.note.queue"] },
      code: `contributes: [${job("mail.note.send")}, ${action("mail.note.queue", ["mail.note.send"])}]`,
    },
  );
  assert.ok(outcome.ok, JSON.stringify(outcome));
  assert.deepEqual([...outcome.value.jobs].map(([name, { owner }]) => [name, owner]).toSorted(), [
    ["mail.note.send", "mail"],
    ["ticket.confirm", "app"],
    ["ticket.remind", "app"],
    ["trash.empty", "app"],
  ]);
  const laterOf = (name: string) => outcome.value.actions.catalog.find((one) => one.name === name)?.later;
  assert.deepEqual([laterOf("ticket.finish"), laterOf("mail.note.queue")], [["ticket.confirm"], ["mail.note.send"]]);
});

test("(S) a job with a role of its own takes no ID yet, and `takes` is refused in the same run, each with its file", async () => {
  const withId = (name: string, more = "") =>
    `job("${name}", { ${more} input: { ticket: id("ticket") }, run() { throw new Error("it ran"); } })`;
  const withoutId = (name: string) => `job("${name}", { runsAs: "robot", input: { note: text() }, run() {} })`;
  const outcome = await prepare(
    {
      "access/robot.ts": 'export const robot = defineRole("robot", { grants: [] });',
      "jobs/a.ts": `import { text } from "@unpublished/contracts";
        export const own = ${withId("ticket.own")}; export const none = ${withoutId("ticket.none")};
        export const robot = ${withId("ticket.robot", 'runsAs: "robot",')};`,
    },
    {
      manifest: { jobs: ["mail.note.send", "mail.note.sort"], schema: ["mail.note", "mail.box", "mail.letter"] },
      code: `contributes: [${withId("mail.note.send")}, ${job("mail.note.sort")}]`,
      schema: { "box.json": thingOf("mail.box"), "letter.json": taking("mail.letter", "box", "mail.box") },
    },
    { "schema/room.json": thingOf("room"), "schema/booking.json": taking("booking", "room") },
  );
  assert.ok(!outcome.ok);
  assert.deepEqual(problemsOf(outcome).toSorted(), [
    ["job.invalid_definition", "jobs/a.ts: ticket.robot: input"],
    ["job.invalid_definition", "mail (mail): mail.note.send: input"],
    ["schema.invalid_value", { file: "schema/booking.json", place: "takes" }],
    ["schema.invalid_value", { plugin: "mail", file: "schema/letter.json", place: "takes" }],
  ]);
  for (const { message, fix } of outcome.problems) {
    assert.match(message, /not possible yet/u);
    assert.match(fix, /take /u);
  }
});

test("(S) a job runs only with a role that there is, never as owner, and one of a plugin only with that of the plugin", async () => {
  const runsAs = (name: string, role: string) => `job("${name}", { runsAs: "${role}", run() {} })`;
  const outcome = await prepare(
    {
      "access/robot.ts": 'export const robot = defineRole("robot", { grants: [] });',
      "jobs/a.ts": `export const a = ${runsAs("ticket.a", "robot")}; export const b = ${runsAs("ticket.b", "robto")};
        export const c = ${runsAs("ticket.c", "owner")};`,
    },
    {
      manifest: { jobs: ["mail.note.send", "mail.note.sort"] },
      code: `contributes: [${runsAs("mail.note.send", "mail.system")}, ${runsAs("mail.note.sort", "mail.boss")}]`,
    },
  );
  assert.deepEqual(problemsOf(outcome), [
    ["job.invalid_definition", "jobs/a.ts: ticket.b: runsAs"],
    ["job.invalid_definition", "jobs/a.ts: ticket.c: runsAs"],
    ["job.invalid_definition", "mail (mail): mail.note.sort: runsAs"],
  ]);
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
