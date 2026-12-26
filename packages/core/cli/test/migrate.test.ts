import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { folderWith, run } from "./support/program.ts";

const subject = { id: "fld_subject", name: "subject", type: "string", max: 200, required: true, personal: true };
const note = { id: "fld_note", name: "note", type: "text", personal: true };
const reason = { id: "fld_reason", name: "reason", type: "text", personal: true };
const priority = {
  ...{ id: "fld_priority", name: "priority", type: "enum", options: ["low", "normal"], default: "normal" },
  personal: false,
};
const ticketWith = (...fields: object[]) => ({
  ...{ format: 1, id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace", title: "subject" },
  fields: [subject, ...fields],
});
const setTicket = (app: string, ...fields: object[]) =>
  writeFileSync(join(app, "schema/ticket.json"), JSON.stringify(ticketWith(...fields)));

function appWith(t: TestContext, fields: object[], config: object = {}): string {
  const app = folderWith(t, {
    "app.config.json": { app: "helpdesk", plugins: [], ...config },
    "schema/ticket.json": ticketWith(...fields),
  });
  assert.equal(run(app, "resolve").status, 0);
  return app;
}
/** An app whose first migration is finished. */
function finishedWith(t: TestContext, ...fields: object[]): string {
  const app = appWith(t, fields);
  assert.equal(run(app, "migrate", "plan").status, 0);
  assert.equal(run(app, "migrate", "finish", "--name", "first").status, 0);
  return app;
}
const asJson = (app: string, ...args: string[]) => {
  const { status, stdout, stderr } = run(app, ...args, "--json");
  assert.equal(stderr, "");
  return { status, ...JSON.parse(stdout) };
};
const nothingNeeded = { confirm: [], adopt: [] };
const loss = (id: string) => ({
  ...{ change: "remove", collection: { owner: "app", id: "col_ticket" } },
  field: { owner: "app", id },
});
const openLoss = (field: string) => ({
  code: "migration.confirm_loss",
  where: [`migrations/next.json: ticket: fields: ${field}`],
  message: `This removes the field ${field} of ticket (owner app), with everything in it.`,
  fix: 'Say yes to this change, or take it back. The command: "fw-dev migrate plan --answers <file>".',
});

test("RFC 18, S-023.1: a first plan is shown and finished", (t) => {
  const app = appWith(t, []);
  const planned = "Planned in migrations/next.json:\n  add ticket (app): instant\n";
  assert.deepEqual(run(app, "migrate", "plan"), { status: 0, stdout: planned, stderr: "" });
  const { status, stdout } = run(app, "migrate", "finish", "--name", "first");
  const [file = "", ...others] = readdirSync(join(app, "migrations"));
  assert.match(file, /^\d{14}-first\.json$/u);
  assert.deepEqual([status, stdout, others], [0, `Finished: migrations/${file}. Commit it.\n`, []]);
  const { format, after, model } = JSON.parse(readFileSync(join(app, "migrations", file), "utf8"));
  assert.deepEqual([format, after, model.collections.length], [1, null, 1]);
});

test("RFC 18 rule 16: without a change it says so", (t) => {
  const app = finishedWith(t);
  const stdout = "Nothing changed, so there is no plan.\n";
  assert.deepEqual(run(app, "migrate", "plan"), { status: 0, stdout, stderr: "" });
  const result = { file: null, changes: [], needed: nothingNeeded, warnings: [] };
  assert.deepEqual(asJson(app, "migrate", "plan"), { status: 0, ok: true, result, problems: [] });
});

test("RFC 26 rule 8: (S) a yes counts for the loss that it names, and for no other", (t) => {
  const app = finishedWith(t, note, reason);
  setTicket(app, reason);
  const needed = { confirm: [loss("fld_note")], adopt: [] };
  const result = {
    ...{ file: "migrations/next.json", changes: ["remove ticket.note (app): removes data"], needed, warnings: [] },
  };
  assert.deepEqual(asJson(app, "migrate", "plan"), { status: 3, ok: false, result, problems: [openLoss("note")] });
  const { status, problems } = asJson(app, "migrate", "finish", "--name", "less");
  assert.deepEqual([status, problems], [3, [openLoss("note")]]);

  writeFileSync(join(app, "yes.json"), JSON.stringify(needed));
  const agreed = asJson(app, "migrate", "plan", "--answers", "yes.json");
  assert.deepEqual(agreed, { status: 0, ok: true, result: { ...result, needed: nothingNeeded }, problems: [] });

  setTicket(app);
  const again = asJson(app, "migrate", "plan", "--answers", "yes.json");
  assert.deepEqual([again.status, again.problems], [3, [openLoss("reason")]]);
  assert.deepEqual(again.result.needed.confirm, [loss("fld_reason")]);
  const { fix, message } = openLoss("reason");
  assert.equal(
    run(app, "migrate", "plan").stdout,
    "Planned in migrations/next.json:\n  remove ticket.note (app): removes data\n  remove ticket.reason (app): removes data\n" +
      `To say yes to all of it, the file for --answers holds: ${JSON.stringify(again.result.needed)}\n` +
      `error migration.confirm_loss\n  ${message}\n  Where: migrations/next.json: ticket: fields: reason\n  Fix: ${fix}\n`,
  );
});

test("RFC 26 rule 50: a default without a fill value is said not to reach the old records", (t) => {
  const app = finishedWith(t);
  setTicket(app, priority);
  const message = "Only new records of ticket get the default of priority. Those that are there stay without a value.";
  const fix = "if they need one too, make the field required, and give a fill value with --answers.";
  const [code, where] = ["migration.default_for_new_only", "migrations/next.json: ticket: fields: priority"];
  assert.deepEqual(asJson(app, "migrate", "plan").result.warnings, [{ code, message, fix, where: [where] }]);
  assert.deepEqual(run(app, "migrate", "plan"), {
    status: 0,
    stdout:
      "Planned in migrations/next.json:\n  add ticket.priority (app): instant\n" +
      `warning ${code}\n  ${message}\n  Where: ${where}\n  Fix: ${fix}\n`,
    stderr: "",
  });
  setTicket(app, { ...priority, required: true });
  const { collection, field } = loss("fld_priority");
  writeFileSync(join(app, "fill.json"), JSON.stringify({ fill: [{ collection, field, value: "low" }] }));
  const filled = asJson(app, "migrate", "plan", "--answers", "fill.json");
  assert.deepEqual([filled.status, filled.result.warnings], [0, []]);
});

test("RFC 26 rule 36: --answers names a file that holds answers, and nothing else", (t) => {
  const app = finishedWith(t, note);
  setTicket(app);
  const { field: _, ...collectionAlone } = loss("fld_note");
  const files = {
    "text.json": "no",
    "list.json": "[]",
    "name.json": '{"confrim":[]}',
    // Without the wrong name, this would be a yes to losing the whole collection.
    "inside.json": JSON.stringify({ confirm: [{ ...collectionAlone, feild: { owner: "app", id: "fld_note" } }] }),
    "twice.json": '{"confirm":[],"confirm":[]}',
  };
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(app, name), text);
  }
  const messages = {
    "gone.json": 'The file "gone.json" is not there.',
    schema: 'The file "schema" cannot be read: folder.',
    "text.json": 'The file "text.json" holds no JSON.',
    "list.json": 'The file "list.json" does not hold answers to a plan.',
    "name.json": 'The file "name.json" does not hold answers to a plan.',
    "inside.json": 'The file "inside.json" does not hold answers to a plan.',
    "twice.json": 'The file "twice.json" does not hold answers to a plan.',
  };
  for (const [name, expected] of Object.entries(messages)) {
    const { status, problems } = asJson(app, "migrate", "plan", "--answers", name);
    assert.deepEqual([status, problems[0].code, problems[0].message], [2, "cli.invalid_value", expected]);
  }
  assert.equal(existsSync(join(app, "migrations/next.json")), false);
});

test("what comes too early ends with 1 and names the command that comes next", (t) => {
  const app = appWith(t, []);
  const early = asJson(app, "migrate", "finish", "--name", "first");
  assert.deepEqual([early.status, early.problems[0].code], [1, "migration.missing"]);
  assert.match(early.problems[0].fix, / The command: "fw-dev migrate plan"\.$/u);
  rmSync(join(app, "plugins.lock.json"));
  const { status, problems } = asJson(app, "migrate", "plan");
  assert.deepEqual([status, problems[0].code], [1, "app.lock_missing"]);
  assert.match(problems[0].fix, / The command: "fw-dev resolve"\.$/u);
});

test("RFC 18 rule 1, RFC 26 rule 13: a migration needs a name of small letters, digits and hyphens", (t) => {
  const app = appWith(t, []);
  assert.equal(asJson(app, "migrate", "finish").problems[0].code, "cli.missing_value");
  const { status, problems } = asJson(app, "migrate", "finish", "--name", "../First");
  assert.deepEqual([status, problems[0].code, problems[0].where], [2, "cli.invalid_value", ["command line: --name"]]);
});

test("RFC 26 rule 49: (S) for the app of a stranger, nothing is connected to and nothing outside is shown", async (t) => {
  let connections = 0;
  const server = createServer(() => {
    connections += 1;
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(typeof address === "object" && address !== null);
  const core = { databaseHost: "127.0.0.1", databasePort: address.port, databasePassword: "env:DEPLOY_TOKEN" };
  const app = appWith(t, [], { settings: { core } });
  assert.equal(run(app, "migrate", "plan").status, 0);
  await setImmediate();
  assert.equal(connections, 0);

  const file = join(app, "schema/other.json");
  symlinkSync("/etc/passwd", file);
  const linked = run(app, "migrate", "plan");
  rmSync(file);
  writeFileSync(file, `${'{"fields":'.repeat(100_000)}"geheim"`);
  const deep = run(app, "migrate", "plan");
  writeFileSync(file, `"${"geheim".repeat(1_000_000)}"`);
  const large = run(app, "migrate", "plan");
  for (const { status, stdout, stderr } of [linked, deep, large]) {
    assert.deepEqual([status, stderr], [1, ""]);
    assert.match(stdout, /^error schema\.\w+\n/u);
    assert.doesNotMatch(stdout, /root:|geheim/u);
  }
});

test("RFC 26 rule 1, RFC 46: migrate plan writes the names for TypeScript, and with a mistake the old ones stay", (t) => {
  const app = appWith(t, []);
  const names = () => readFileSync(join(app, ".types/app.d.ts"), "utf8");
  setTicket(app, note);
  assert.equal(run(app, "migrate", "plan").status, 0);
  const before = names();
  assert.match(before, /"note"/);
  writeFileSync(join(app, "schema/ticket.json"), "{");
  assert.equal(run(app, "migrate", "plan").status, 1);
  assert.equal(names(), before);
  rmSync(join(app, ".types"), { recursive: true });
  writeFileSync(join(app, ".types"), "mine");
  setTicket(app, note);
  const { status, result } = asJson(app, "migrate", "plan");
  assert.deepEqual(
    [status, result.file, result.warnings.map(({ code }: { code: string }) => code)],
    [0, "migrations/next.json", ["app.types_not_written"]],
  );
});

test("RFC 46: migrate plan writes the names also while a yes is missing", (t) => {
  const app = finishedWith(t, note);
  setTicket(app);
  assert.equal(run(app, "migrate", "plan").status, 3);
  const names = readFileSync(join(app, ".types/app.d.ts"), "utf8");
  assert.deepEqual([/"subject"/.test(names), /"note"/.test(names)], [true, false]);
});

test("a field that becomes unique later is refused, and one in a new collection or that loses it is not", (t) => {
  const field = (name: string, more: object = {}) => ({
    ...{ id: `fld_${name}`, name, type: "string", personal: false },
    ...more,
  });
  const unique = { unique: true };
  // The framework counts a number itself, so no two are the same.
  const number = { type: "number" };
  const app = finishedWith(t, field("code"), field("key", unique), field("number", number));
  const allowed = [field("key"), field("number", { ...number, ...unique }), field("plain")];
  const about = field("about", { type: "relation", target: "ticket", ...unique });
  setTicket(app, field("code", unique), field("fresh", unique), about, ...allowed);
  const refused = asJson(app, "migrate", "plan");
  assert.equal(refused.status, 1);
  assert.deepEqual(
    refused.problems.map(({ code, where }: { code: string; where: string[] }) => [code, ...where]).sort(),
    ["about", "code", "fresh"].map((name) => ["migration.unsupported_change", `ticket: fields: ${name}: unique`]),
  );
  assert.match(JSON.stringify(refused.problems), /becomes unique, .* That is not possible yet/u);
  assert.equal(existsSync(join(app, "migrations/next.json")), false);

  setTicket(app, field("code"), ...allowed);
  const order = {
    ...{ format: 1, id: "col_order", name: "order", plural: "orders", scope: "workspace" },
    fields: [field("reference", unique)],
  };
  writeFileSync(join(app, "schema/order.json"), JSON.stringify(order));
  const { status, problems } = asJson(app, "migrate", "plan");
  assert.deepEqual([status, problems], [0, []]);
});
