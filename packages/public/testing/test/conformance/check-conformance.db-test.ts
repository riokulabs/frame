// The tests of a real app with one call (RFC 33 rules 5, 26, 27, 34, 35 and 47).
import assert from "node:assert/strict";
import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type DatabaseOptions, makeTestDatabase } from "@unpublished/database";
import { checkConformance } from "@unpublished/testing";
import { folderWith, packages, setups, temporary } from "../support/folder.ts";
import { databasesOfTheKit, line, setup } from "../support/relay.ts";

const other = setup.engine === "postgres" ? "mariadb" : "postgres";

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

test("S-053.1, S-053.3: the tests of an app run on the server that is there, and the other one is untested", async () => {
  const report = await checkConformance(await appWith(saves));
  assert.deepEqual(report.problems, []);
  assert.deepEqual(report.untested, []);
  assert.deepEqual(report.tried, { collections: 0, relations: 0, actions: 0, requests: 2 });
  assert.equal(report.result, "untested");
  assert.deepEqual(
    report.setups.map(({ name, tried, why }) => ({ name, tried, why })),
    [
      ...["postgres", "mariadb"].map((name) => ({
        ...{ name, tried: name === setup.engine, why: name === other ? "no setup" : undefined },
      })),
      { name: "galera", tried: false, why: undefined },
    ],
  );
  assert.match(report.setups.find(({ name }) => name === setup.engine)?.version ?? "", /^\d+\.\d+/);
  assert.ok(line.made.size > 0);
  assert.deepEqual(await databasesOfTheKit(), []);
});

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

test("(S) RFC 33 rule 5: one process ends halfway: its database is gone, and that of another one stays", async (t) => {
  const file = join(temporary, "twice.json");
  writeFileSync(file, JSON.stringify([setup, setup]));
  process.env["APP_TEST_SETUPS_FILE"] = file;
  t.after(() => {
    process.env["APP_TEST_SETUPS_FILE"] = setups;
  });
  const before = line.made.size;
  // The second one goes on while what the first one left is removed.
  const code = `test("asks", async () => {
    const { system } = await app.workspace();
    for (let count = 0; count < 20; count += 1) {
      await system.run("ticket.create", { title: "Door" });
      if (process.env.APP_TEST_SETUP === "1") process.exit(0);
      await new Promise((done) => setTimeout(done, 100));
    }
  });`;
  const { problems, setups: told, tried } = await checkConformance(await appWith(code));
  assert.deepEqual(
    problems.map(({ code: found }) => found),
    ["conformance.no_answer"],
  );
  assert.equal(tried.requests, 20);
  assert.ok(told.every(({ tried: isTried, why }) => !isTried || why === undefined));
  assert.ok(line.made.size >= before + 2);
  assert.deepEqual(await databasesOfTheKit(), []);
});
