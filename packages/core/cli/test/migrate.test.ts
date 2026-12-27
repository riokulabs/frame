import assert from "node:assert/strict";
import { existsSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { migrateExpand, migratePlan } from "../src/commands/migrate.ts";
import { folderWith, run } from "./support/program.ts";

const subject = { id: "fld_subject", name: "subject", type: "string", max: 200, required: true, personal: true };
const note = { id: "fld_note", name: "note", type: "text", personal: true };
const reason = { id: "fld_reason", name: "reason", type: "text", personal: true };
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

test("(S) a yes to one field in which `field` is misspelled is refused, or it would be one to the whole collection", (t) => {
  const app = finishedWith(t, note);
  setTicket(app);
  const { field, ...collectionAlone } = loss("fld_note");
  writeFileSync(join(app, "yes.json"), JSON.stringify({ confirm: [{ ...collectionAlone, feild: field }] }));
  const { status, problems } = asJson(app, "migrate", "plan", "--answers", "yes.json");
  assert.deepEqual([status, problems[0].code], [2, "cli.invalid_value"]);
  assert.equal(existsSync(join(app, "migrations/next.json")), false);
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

test("S-076.2 plan and expand say what the framework does with its own tables, and from where there is no way back", () => {
  const change = {
    owner: "core",
    form: 2,
    version: "2.0.0",
    change: "add-column sys_job.reason",
    cost: "instant",
    part: "expand",
  } as const;
  const last = { ...change, change: "remove sys_job.old", cost: "removes", part: "contract" } as const;
  const nothing = { file: null, changes: [], needed: { confirm: [], adopt: [] }, warnings: [] };
  assert.deepEqual(migratePlan.inWords({ ...nothing, framework: [change, last] }, true), [
    "Nothing changed, so there is no plan.",
    "The framework changes its own tables in a database of an older version:",
    "  form 2 (version 2.0.0): add-column sys_job.reason: instant",
    "  form 2 (version 2.0.0): remove sys_job.old: removes data, with contract, and there is no way back",
  ]);
  assert.deepEqual(migrateExpand.inWords({ done: [], production: false, framework: [change] }, true), [
    "The framework brought its own tables along:",
    "  form 2 (version 2.0.0): add-column sys_job.reason: instant",
    "The app has nothing new.",
  ]);
});
