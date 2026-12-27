// The tests of a real app with one call (RFC 33 rules 5, 26, 27, 34, 35 and 47).
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type DatabaseOptions, makeTestDatabase } from "@unpublished/database";
import { checkConformance } from "@unpublished/testing";
import { folderWith, packages, setups, temporary } from "../support/folder.ts";
import { databasesOfTheKit, setup } from "../support/relay.ts";

async function appWith(tests: string): Promise<string> {
  const folder = await folderWith({
    "package.json": { type: "module" },
    "app.config.json": { app: "helpdesk", plugins: [], settings: { core: { appKey: "env:DESK_KEY" } } },
    "schema/ticket.json": {
      ...{ format: 1, id: "col_ticket", name: "ticket", plural: "tickets", scope: "workspace" },
      fields: [{ id: "fld_title", name: "title", type: "string", required: true, personal: false }],
    },
    "tests/ticket.test.ts": `import assert from "node:assert/strict";
      import { join } from "node:path";
      import { test } from "node:test";
      import { testApp } from "@unpublished/testing";
      const app = await testApp(join(import.meta.dirname, ".."));
      ${tests}`,
  });
  symlinkSync(join(packages, "public/testing"), join(folder, "node_modules/@unpublished/testing"));
  return folder;
}
const saves = `test("saves", async () => {
  const { system } = await app.workspace();
  const { id } = await system.run("ticket.create", { title: "Door" });
  assert.equal((await system.get("ticket", String(id))).title, "Door");
});`;

test("(S) S-053.1: a test that fails is told without the secret and the password in its error", async () => {
  process.env["DESK_KEY"] = "the-very-secret-key-of-the-desk-0123456789";
  const fails = `test("fails", async () => {
    await (await app.workspace()).system.run("ticket.create", { title: "Door" });
    throw new Error("with " + process.env.DESK_KEY + " and ${setup.password}");
  });`;
  const report = await checkConformance(await appWith(fails));
  assert.equal(report.result, "failed");
  assert.deepEqual(
    report.problems.map(({ code }) => code),
    ["conformance.test_failed"],
  );
  const text = JSON.stringify(report);
  // The test itself has failed, and not a file that cannot run.
  assert.match(text, /Test: ticket\.test\.ts, \\"fails\\".*\\"with \[secret\] and \[secret\]\\"/);
  assert.equal(report.tried.requests, 1);
  assert.ok(!text.includes(process.env["DESK_KEY"] ?? "") && !text.includes(setup.password), text);
  assert.deepEqual(await databasesOfTheKit(), []);
});

test("(S) S-053.3: nothing runs when the database of a setup is not empty", async (t) => {
  const { engine, host, port, user, password, database } = setup;
  const options: DatabaseOptions = {
    ...{ engine, host, port, user, name: database, password: { reveal: () => password }, tls: false },
  };
  const used = await makeTestDatabase(options);
  t.after(() => used.remove());
  const file = join(temporary, "used.json");
  writeFileSync(file, JSON.stringify([setup, { ...setup, database: used.name }]));
  process.env["APP_TEST_SETUPS_FILE"] = file;
  t.after(() => {
    process.env["APP_TEST_SETUPS_FILE"] = setups;
  });
  const { result, tried, problems, setups: told } = await checkConformance(await appWith(saves));
  assert.equal(result, "failed");
  assert.equal(tried.requests, 0);
  assert.deepEqual(
    problems.map(({ code }) => code),
    ["conformance.not_empty"],
  );
  assert.ok(told.every((one) => !one.tried));
});
