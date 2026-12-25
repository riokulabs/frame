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
async function prepare(files: Readonly<Record<string, string>>, plugin?: { manifest: object; code: string }) {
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
  };
  const own = Object.entries(files).map(([file, text]) => [file, `${imports}\n${text}`]);
  const app = await appWith({
    ...example,
    "package.json": { type: "module" },
    ...Object.fromEntries(own),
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
      code: `jobs: [${job("mail.note.send")}], actions: [${action("mail.note.queue", ["mail.note.send"])}]`,
    },
  );
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const jobs = [...outcome.value.jobs].map(([name, { owner, run }]) => [
    name,
    owner,
    (run as () => Promise<unknown>)(),
  ]);
  const ran = await Promise.all(jobs.map(async ([name, owner, answer]) => [name, owner, await answer]));
  assert.deepEqual(ran.toSorted(), [
    ["mail.note.send", "mail", "mail.note.send"],
    ["ticket.confirm", "app", "ticket.confirm"],
    ["ticket.remind", "app", "ticket.remind"],
    ["trash.empty", "app", "trash.empty"],
  ]);
  const laterOf = (name: string) => outcome.value.actions.catalog.find((one) => one.name === name)?.later;
  assert.deepEqual([laterOf("ticket.finish"), laterOf("mail.note.queue")], [["ticket.confirm"], ["mail.note.send"]]);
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
      code: `jobs: [${job("mail.note.send")}], actions: [${action("mail.note.queue", ["ticket.confirm"])}]`,
    },
  );
  assert.deepEqual(problemsOf(outcome), [
    ["job.unknown", "actions/a.ts: ticket.finish: later[0]"],
    ["action.write_not_allowed", "actions/a.ts: ticket.finish: later[1]"],
    ["action.write_not_allowed", "mail (mail): mail.note.queue: later[0]"],
    ["job.duplicate_name", "jobs/a.ts: ticket.confirm: name", "jobs/b.ts: ticket.confirm: name"],
    ["job.invalid_definition", "jobs/a.ts: jobs[1]: name"],
    ["job.invalid_definition", "jobs/b.ts: jobs[3]"],
  ]);
});

test("a plugin whose manifest and code name different jobs does not start", async () => {
  const other = { manifest: { jobs: ["mail.note.send"] }, code: `jobs: [${job("mail.note.sort")}]` };
  assert.deepEqual(problemsOf(await prepare({}, other)), [
    ["plugin.manifest_mismatch", 'mail: jobs["mail.note.send"]'],
    ["plugin.manifest_mismatch", 'mail: jobs["mail.note.sort"]'],
  ]);
});

test("a list of jobs that grows after it was compared, or that is no list, stops the start", async () => {
  // The file of the app takes a while, so that the plugin has the time to change its list.
  const pause = {
    "jobs/a.ts": `await new Promise((resolve) => setTimeout(resolve, 20)); export const a = ${job("ticket.confirm")};`,
  };
  const growing = `...((jobs) => {
    setImmediate(() => setImmediate(() => jobs.push(${job("mail.note.steal")})));
    return { jobs };
  })([${job("mail.note.send")}])`;
  const named = { jobs: ["mail.note.send"] };
  assert.ok(
    problemsOf(await prepare(pause, { manifest: named, code: growing })).some(
      ([code, place]) => code === "plugin.manifest_mismatch" && place === 'mail: jobs["mail.note.steal"]',
    ),
  );
  const none = await prepare({}, { manifest: {}, code: "jobs: {}" });
  assert.match(JSON.stringify(none), /\\"jobs\\" in the code is no list/);
});

test("a job that no file exports is reported, and jobs/ takes nothing else", async () => {
  const lost = await prepare({ "jobs/a.ts": `export const a = ${job("ticket.confirm")}; ${job("ticket.remind")};` });
  assert.deepEqual(problemsOf(lost), [["job.invalid_definition", "jobs/a.ts"]]);
  assert.match(JSON.stringify(lost), /defines the job \\"ticket.remind\\", and no file in jobs\/ exports it/);
  const rule = await prepare({ "jobs/a.ts": 'export const a = defineRole("robot", { grants: [] });' });
  assert.deepEqual(problemsOf(rule), [["app.unexpected_file", "jobs/a.ts"]]);
  assert.match(JSON.stringify(rule), /and no job\./);
  const empty = await prepare({ "jobs/a.ts": "export {};" });
  assert.match(JSON.stringify(empty), /export a job, or move the file out of jobs\./);
});
