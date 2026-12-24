import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { folderWith, run } from "./support/program.ts";

const ticket = {
  ...{ format: 1, id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace" },
  fields: [{ id: "fld_subject", name: "subject", type: "string", required: true, personal: true }],
};
const appWith = (t: TestContext) =>
  folderWith(t, {
    "app.config.json": { app: "helpdesk", plugins: ["mail"] },
    "schema/ticket.json": ticket,
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": { format: 1, key: "mail", module: "./index.js" },
  });
const lockOf = (app: string) => readFileSync(join(app, "plugins.lock.json"), "utf8");

test("RFC 26 rule 49: (S) resolve locks an app and runs no code of it or of a plugin", (t) => {
  const app = appWith(t);
  const code = 'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), "");';
  mkdirSync(join(app, "actions"));
  writeFileSync(join(app, "actions/close.ts"), code);
  writeFileSync(join(app, "node_modules/mail/index.js"), code);
  const stdout = "The app is locked. Commit plugins.lock.json.\n";
  assert.deepEqual(run(app, "resolve"), { status: 0, stdout, stderr: "" });
  const first = lockOf(app);
  const again = "The app was locked already. Nothing has changed.\n";
  assert.deepEqual(run(app, "resolve"), { status: 0, stdout: again, stderr: "" });
  assert.equal(lockOf(app), first);
  assert.deepEqual(
    [existsSync(join(app, "actions/ran")), existsSync(join(app, "node_modules/mail/ran"))],
    [false, false],
  );
});

test("RFC 26 rule 1: with a mistake in a schema file, the lock file stays as it was, or is not made", (t) => {
  const app = appWith(t);
  const broken = "{";
  writeFileSync(join(app, "schema/ticket.json"), broken);
  assert.equal(run(app, "resolve").status, 1);
  assert.equal(existsSync(join(app, "plugins.lock.json")), false);

  writeFileSync(join(app, "schema/ticket.json"), JSON.stringify(ticket));
  assert.equal(run(app, "resolve").status, 0);
  const before = lockOf(app);
  // This would change the lock file too, if the schema files were right.
  writeFileSync(join(app, "app.config.json"), JSON.stringify({ app: "helpdesk", plugins: ["mail", "csat"] }));
  mkdirSync(join(app, "node_modules/csat/schema"), { recursive: true });
  writeFileSync(join(app, "node_modules/csat/package.json"), "{}");
  const manifest = { format: 1, key: "csat", module: "./index.js", schema: { collections: ["survey"] } };
  writeFileSync(join(app, "node_modules/csat/plugin.manifest.json"), JSON.stringify(manifest));
  writeFileSync(join(app, "node_modules/csat/schema/survey.json"), broken);
  writeFileSync(join(app, "schema/ticket.json"), broken);
  const { status, stdout, stderr } = run(app, "resolve", "--json");
  const { ok, result, problems } = JSON.parse(stdout);
  assert.deepEqual([status, stderr, ok, result], [1, "", false, null]);
  assert.deepEqual(
    problems.map(({ code, where }: { code: string; where: string[] }) => [code, where]),
    [
      ["schema.invalid_json", ["schema/ticket.json"]],
      ["schema.invalid_json", ["csat: schema/survey.json"]],
    ],
  );
  assert.equal(lockOf(app), before);
});

test("RFC 26 rule 1, RFC 46: resolve writes the names for TypeScript, and with a mistake the old ones stay", (t) => {
  const app = appWith(t);
  assert.equal(run(app, "resolve").status, 0);
  const names = () => readFileSync(join(app, ".types/app.d.ts"), "utf8");
  const before = names();
  assert.match(before, /"ticket"/);
  writeFileSync(join(app, "schema/ticket.json"), "{");
  assert.equal(run(app, "resolve").status, 1);
  assert.equal(names(), before);
  // The lock file does not change with this one, but the names do.
  writeFileSync(join(app, "schema/ticket.json"), JSON.stringify({ ...ticket, name: "wish", plural: "wishes" }));
  assert.equal(run(app, "resolve").status, 0);
  assert.match(names(), /"wish"/);
});

test("RFC 46 rule 12: names that cannot be written are a warning, and the app is locked", (t) => {
  const app = appWith(t);
  writeFileSync(join(app, ".types"), "mine");
  const { status, stdout, stderr } = run(app, "resolve", "--json");
  const warning = {
    ...{ code: "app.types_not_written", where: [join(app, ".types")] },
    message: "The names of the collections were not written for TypeScript: it is no ordinary folder.",
    fix: "remove what stands at .types, or let the app write there.",
  };
  assert.deepEqual(
    [status, stderr, JSON.parse(stdout)],
    [0, "", { ok: true, result: { written: true, differences: [], warnings: [warning] }, problems: [] }],
  );
  assert.equal(readFileSync(join(app, ".types"), "utf8"), "mine");
  assert.match(lockOf(app), /"mail"/);
  assert.match(
    run(app, "resolve").stdout,
    /^The app was locked already\. Nothing has changed\.\nwarning app\.types_not_written/,
  );
});
