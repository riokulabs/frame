// `types`, and a `.types` that leads somewhere else (RFC 26 rules 1 and 49, RFC 46 rules 8 to 12).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { folderWith, run } from "./support/program.ts";

const ticket = {
  ...{ format: 1, id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace" },
  fields: [{ id: "fld_subject", name: "subject", type: "string", required: true, personal: true }],
};
const appWith = (t: TestContext) =>
  folderWith(t, { "app.config.json": { app: "helpdesk", plugins: [] }, "schema/ticket.json": ticket });
const asJson = (app: string, ...args: string[]) => {
  const { status, stdout, stderr } = run(app, ...args, "--json");
  assert.equal(stderr, "");
  return { status, ...JSON.parse(stdout) };
};

test("RFC 26 rule 1: types writes only the names, and says whether it had to", (t) => {
  const app = appWith(t);
  const unlocked = asJson(app, "types");
  assert.deepEqual([unlocked.status, unlocked.problems[0].code], [1, "app.lock_missing"]);
  assert.deepEqual(readdirSync(app).toSorted(), ["app.config.json", "schema"]);

  assert.equal(run(app, "resolve").status, 0);
  rmSync(join(app, ".types"), { recursive: true });
  const written = "The names of the collections are in .types/app.d.ts, for TypeScript.\n";
  assert.deepEqual(run(app, "types"), { status: 0, stdout: written, stderr: "" });
  assert.match(readFileSync(join(app, ".types/app.d.ts"), "utf8"), /"ticket"/);
  assert.deepEqual(asJson(app, "types"), { status: 0, ok: true, result: { written: false }, problems: [] });
  const again = "The names of the collections were right already. Nothing has changed.\n";
  assert.deepEqual(run(app, "types"), { status: 0, stdout: again, stderr: "" });
  assert.deepEqual(readdirSync(app).toSorted(), [".types", "app.config.json", "plugins.lock.json", "schema"]);
});

test("RFC 26 rule 49: (S) types runs no code of the app", (t) => {
  const app = appWith(t);
  mkdirSync(join(app, "actions"));
  const code = 'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), "");';
  writeFileSync(join(app, "actions/close.ts"), code);
  assert.equal(run(app, "resolve").status, 0);
  assert.equal(run(app, "types").status, 0);
  assert.equal(existsSync(join(app, "actions/ran")), false);
});

test("RFC 46 rule 12: (S) nothing is written behind a link: a warning, and for types a problem", (t) => {
  const app = appWith(t);
  const elsewhere = folderWith(t, {});
  symlinkSync(elsewhere, join(app, ".types"));
  const code = "app.types_not_written";
  const codes = (all: { code: string }[]) => all.map((one) => one.code);
  for (const args of [["resolve"], ["migrate", "plan"]]) {
    const { status, ok, result, problems } = asJson(app, ...args);
    assert.deepEqual([status, ok, codes(result.warnings), problems], [0, true, [code], []], args.join(" "));
  }
  const { status, ok, result, problems } = asJson(app, "types");
  assert.deepEqual([status, ok, result, codes(problems)], [1, false, null, [code]]);
  assert.deepEqual(readdirSync(elsewhere), []);
});
