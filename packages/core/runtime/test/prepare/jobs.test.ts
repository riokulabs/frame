// The jobs of an app and of its plugins, from their files to the prepared app.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { jobsWithoutRight } from "../../src/prepare/check-jobs.ts";
import { appWith, example } from "../support/example-app.ts";

const contracts = join(import.meta.dirname, "../../../contracts");
const imports = 'import { defineAction, defineRole, id, job } from "@unpublished/contracts";';
const job = (name: string) => `job("${name}", { async run() { return "${name}"; } })`;
const action = (name: string, more = "") =>
  `defineAction("${name}", { summary: "x", input: {}, output: {}, risk: "low", ${more} async run() { return {}; } })`;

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
      framework: "~0.0.0",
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
const taking = (name: string, thing: string, target = thing, more: object = {}) => ({
  ...{ format: 1, id: `col_${name.split(".").at(-1)}`, name, plural: `${name.split(".").at(-1)}s`, scope: "workspace" },
  fields: [
    {
      id: `fld_${name.split(".").at(-1)}_${thing}`,
      name: thing,
      type: "relation",
      target,
      required: true,
      personal: false,
    },
    {
      id: `fld_${name.split(".").at(-1)}_chairs`,
      name: "chairs",
      type: "integer",
      min: 1,
      required: true,
      personal: false,
    },
    { id: `fld_${name.split(".").at(-1)}_seat`, name: "seat", type: "string", personal: false },
  ],
  takes: [{ id: `tak_${name.split(".").at(-1)}`, thing, ...more }],
});
const thingOf = (name: string) => ({
  ...{ format: 1, id: `col_${name.split(".").at(-1)}`, name, plural: `${name.split(".").at(-1)}s`, scope: "workspace" },
  fields: [
    { id: "fld_name", name: "name", type: "string", personal: false },
    { id: "fld_size", name: "size", type: "integer", required: true, personal: false },
  ],
});

test("each export of a file in jobs/ is a job, and those of a plugin stand beside them", async () => {
  const outcome = await prepare(
    {
      "jobs/mail.ts": `export const confirm = ${job("ticket.confirm")}; export const remind = ${job("ticket.remind")};`,
      "jobs/later/clean.ts": `export default ${job("trash.empty")};`,
      "actions/a.ts": `export const finish = ${action("ticket.finish")};`,
      // An action and a job may have the same name.
      "actions/b.ts": `export const confirm = ${action("ticket.confirm")};`,
    },
    {
      manifest: { jobs: ["mail.note.send"], actions: ["mail.note.queue"] },
      code: `contributes: [${job("mail.note.send")}, ${action("mail.note.queue")}]`,
    },
  );
  assert.ok(outcome.ok, JSON.stringify(outcome));
  assert.deepEqual([...outcome.value.jobs].map(([name, { owner }]) => [name, owner]).toSorted(), [
    ["mail.note.send", "mail"],
    ["ticket.confirm", "app"],
    ["ticket.remind", "app"],
    ["trash.empty", "app"],
  ]);
});

test("(S) a job with a role of its own takes an ID, and asRole only if the app chose the role", async () => {
  const withId = (name: string, more = "", settings = "") =>
    `job("${name}", { ${more} input: { ticket: id("ticket"${settings}) }, run() {} })`;
  const [robot, asRole] = ['runsAs: "robot",', ", { asRole: true }"];
  const outcome = await prepare(
    {
      "access/robot.ts": 'export const robot = defineRole("robot", { grants: [] });',
      "jobs/a.ts": `export const a = ${withId("ticket.a", robot)}; export const b = ${withId("ticket.b", robot, asRole)};
        export const c = ${withId("ticket.c", "", asRole)};`,
    },
    {
      manifest: { jobs: ["mail.note.send", "mail.note.sort"] },
      code: `contributes: [${withId("mail.note.send")}, ${withId("mail.note.sort", 'runsAs: "mail.system",', asRole)}]`,
    },
  );
  assert.deepEqual(problemsOf(outcome), [
    ["job.invalid_definition", "jobs/a.ts: ticket.c: input.ticket.asRole"],
    ["job.invalid_definition", "mail (mail): mail.note.sort: input.ticket.asRole"],
  ]);
});

test("(S) an app starts with `takes`, also with that of a plugin", async () => {
  const room = { "schema/room.json": thingOf("room") };
  const whole = await prepare({}, undefined, {
    ...{ ...room, "schema/booking.json": taking("booking", "room") },
    "schema/loan.json": taking("loan", "room", "room", { of: "size", amount: "chairs" }),
    "schema/ticket.json": taking("ticket", "room", "room", { value: "seat" }),
  });
  assert.deepEqual(problemsOf(whole), []);
  const taken = await prepare(
    {},
    {
      manifest: { schema: ["mail.note", "mail.box", "mail.letter"] },
      code: "contributes: []",
      schema: { "box.json": thingOf("mail.box"), "letter.json": taking("mail.letter", "box", "mail.box") },
    },
    room,
  );
  assert.deepEqual(problemsOf(taken), []);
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

test("(S) every wrong job is reported in one run, and so is a list of jobs, which nothing takes any more", async () => {
  const outcome = await prepare(
    {
      "jobs/a.ts": `export const a = ${job("ticket.confirm")}; export const b = ${job("mail.note.steal")};`,
      "jobs/b.ts": `export const a = ${job("ticket.confirm")}; export const wrong = 1;`,
      "actions/a.ts": `export const finish = ${action("ticket.finish", 'later: ["ticket.confirm"],')};`,
    },
    {
      manifest: { jobs: ["mail.note.send"], actions: ["mail.note.queue"] },
      code: `contributes: [${job("mail.note.send")}, ${action("mail.note.queue", 'later: ["mail.note.send"],')}]`,
    },
  );
  assert.deepEqual(problemsOf(outcome), [
    ["action.invalid_definition", "actions/a.ts: ticket.finish: later"],
    ["action.invalid_definition", "mail (mail): mail.note.queue: later"],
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

const changing = (name: string, more = "") => `job("${name}", { writes: ["ticket"], ${more} async run() {} })`;
const role = (name: string, ...rights: string[]) =>
  `export const ${name} = defineRole("${name}", { grants: [${rights.map((one) => `allow("${one}")`).join(", ")}] });`;

test("(S) a job with writes is an action that nobody can call, and the start names one that no role allows", async () => {
  const outcome = await prepare(
    {
      "access/roles.ts": `import { allow } from "@unpublished/contracts"; ${role("agent", "ticket.count")} ${role("robot", "ticket.tidy")}`,
      "jobs/a.ts": `export const a = ${changing("ticket.count")}; export const b = ${changing("ticket.tidy", 'runsAs: "robot",')};
        export const c = ${changing("ticket.lonely")}; export const d = ${job("ticket.read")};`,
    },
    {
      manifest: { jobs: ["mail.note.sort"], runsAs: { role: "mail.system", grants: ["mail.note.sort"] } },
      code: `contributes: [job("mail.note.sort", { writes: ["mail.note"], async run() {} })]`,
    },
  );
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { actions, byRoute, run, notes, jobs } = outcome.value;
  const all = ["mail.note.sort", "ticket.count", "ticket.lonely", "ticket.tidy"];
  assert.deepEqual([...byRoute].toSorted(), all);
  assert.deepEqual([[...run.keys()], jobs.size], [[], 5]);
  const found = actions.catalog.filter(({ name }) => byRoute.has(name));
  assert.deepEqual(found.map(({ name, writes, runsAs }) => [name, writes, runsAs]).toSorted(), [
    ["mail.note.sort", ["mail.note"], undefined],
    ["ticket.count", ["ticket"], undefined],
    ["ticket.lonely", ["ticket"], undefined],
    ["ticket.tidy", ["ticket"], "robot"],
  ]);
  assert.deepEqual(
    notes.map(({ code, where }) => [code, ...where]),
    [["job.for_nobody", "jobs/a.ts: ticket.lonely: writes"]],
  );
});

test("(S) a job with writes needs a role that may do it, a name of its own, and collections that there are", async () => {
  const allow = 'import { allow } from "@unpublished/contracts";';
  const robot = `${allow} ${role("robot")}`;
  const ofRole = await prepare(
    { "access/roles.ts": robot, "jobs/a.ts": `export const a = ${changing("ticket.tidy", 'runsAs: "robot",')};` },
    {
      manifest: { jobs: ["mail.note.sort"] },
      code: `contributes: [job("mail.note.sort", { writes: ["mail.note"], async run() {} })]`,
    },
  );
  assert.deepEqual(problemsOf(ofRole), [
    ["job.invalid_definition", "jobs/a.ts: ticket.tidy: writes"],
    ["job.invalid_definition", "mail (mail): mail.note.sort: writes"],
  ]);
  const twice = await prepare({
    "jobs/a.ts": `export const a = ${changing("ticket.finish")};`,
    "actions/a.ts": `export const a = ${action("ticket.finish")};`,
  });
  assert.deepEqual(problemsOf(twice), [
    ["job.duplicate_name", "actions/a.ts: ticket.finish: name", "jobs/a.ts: ticket.finish: name"],
  ]);
  const called = await prepare({
    "jobs/a.ts": `export const a = ${changing("ticket.count")};`,
    "actions/a.ts": `export const a = ${action("ticket.finish", 'calls: ["ticket.count"],')};`,
  });
  assert.deepEqual(problemsOf(called), [["action.forbidden_call", "actions/a.ts"]]);
  const unknown = await prepare({
    "jobs/a.ts": `export const a = job("ticket.count", { writes: ["tickets"], async run() {} });`,
  });
  assert.deepEqual(problemsOf(unknown), [["action.unknown_write", "jobs/a.ts: ticket.count: writes[0]"]]);
});

test("(S) no text about a missing right shows a name with a secret in it", () => {
  const job = { owner: "app", input: {}, until: { tries: 1 }, rounds: {}, writes: ["ticket"], run() {} };
  const jobs = [
    { ...job, name: "ticket.hunter2", runsAs: "robot" },
    { ...job, name: "ticket.tidy", runsAs: "hunter2" },
    { ...job, name: "ticket.hunter2x" },
  ];
  const { problems, notes } = jobsWithoutRight(
    new Map(jobs.map((one) => [one.name, one])),
    { entries: [], others: [], defined: [] },
    { loaded: { plugins: [], holdsSecret: (text) => text.includes("hunter2") }, isAllowed: () => false },
  );
  assert.deepEqual([problems.length, notes.length], [2, 1]);
  assert.doesNotMatch(JSON.stringify([problems, notes]), /hunter2/u);
});

test("(S) check names an open route in which a stranger can change a record by its ID, and the job that could not run there", async () => {
  const outcome = await prepare({
    "access/form.ts": `import { allow } from "@unpublished/contracts";
      export const form = defineRole("form", { grants: [allow("ticket.shut"), allow("ticket.close"), allow("ticket.read")] });`,
    "routes/close.ts": `import { on, route } from "@unpublished/contracts";
      const open = { from: "anyone", runsAs: "form", limit: "30 per hour" } as const;
      export const close = route("POST /tickets/:ticket/close", { ...open,
        action: "ticket.shut", writes: [], calls: ["ticket.close"], params: { ticket: id("ticket") },
        async handle({ params, run }) { await run("ticket.close", { id: params.ticket }); } });
      export const tell = job("ticket.tell", { input: { ticket: id("ticket") }, run() {} });
      export const count = job("ticket.count", { runsAs: "form", run() {} });
      export const after = on("ticket.updated", ({ event, later }) => {
        later(count, {});
        if (event.changed.includes("status")) later(tell, { ticket: event.record });
      });`,
  });
  const warnings = outcome.ok ? outcome.value.warnings : [];
  assert.deepEqual(
    warnings
      .filter(({ code }) => code === "route.changes_named" || code === "job.needs_role")
      .map(({ code, message }) => [code, message]),
    [
      [
        "route.changes_named",
        "Anybody who knows an ID can change that record here: POST /tickets/:ticket/close, with ticket.",
      ],
      [
        "job.needs_role",
        "The job ticket.tell follows ticket.updated, and POST /tickets/:ticket/close can cause that with nobody signed in. Without a role of its own, the job cannot run, and nothing is saved there.",
      ],
    ],
    JSON.stringify(outcome.ok ? "" : outcome.problems),
  );
});
