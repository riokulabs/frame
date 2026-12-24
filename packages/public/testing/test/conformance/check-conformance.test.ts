// What the report says of the setups (RFC 33 rules 5, 6, 26 and 35). It needs no database.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { checkConformance, showTestReport } from "@unpublished/testing";
import { missing, whatIsLeft } from "../../src/conformance/check-conformance.ts";
import { makeTestReport } from "../../src/run-report/run-report.ts";

const folder = mkdtempSync(join(tmpdir(), "check-conformance-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const noGalera = { name: "galera", tried: false };

test("S-053.3: without a list of setups nothing was run, and it says how to name one", async () => {
  delete process.env["APP_TEST_SETUPS_FILE"];
  const { result, setups, problems } = await checkConformance(folder);
  assert.equal(result, "untested");
  assert.deepEqual(setups, [
    { name: "postgres", tried: false, why: "no setup" },
    { name: "mariadb", tried: false, why: "no setup" },
    noGalera,
  ]);
  assert.deepEqual(
    problems.map(({ code, where }) => ({ code, where })),
    [{ code: "test.no_setup", where: ["APP_TEST_SETUPS_FILE"] }],
  );
});

test("(S) S-053.3: a server that does not answer is untested with the reason, and without the password", async () => {
  const file = join(folder, "setups.json");
  const login = { host: "127.0.0.1", port: 1, user: "tests", password: "its password", database: "tests" };
  writeFileSync(file, JSON.stringify([{ engine: "postgres", ...login }]));
  process.env["APP_TEST_SETUPS_FILE"] = file;
  const report = await checkConformance(folder);
  assert.equal(report.result, "untested");
  const postgres = report.setups.find(({ name }) => name === "postgres");
  assert.equal(postgres?.tried, false);
  assert.match(postgres?.why ?? "", /^database\.unavailable: /);
  assert.ok(!JSON.stringify(report).includes("its password"));
});

test("RFC 33 rule 5: a database that may be left is named beside its setup, and the result stays", () => {
  const setups = [
    {
      name: "postgres",
      version: "16.15",
      tried: true,
      counts: true,
      why: whatIsLeft(["check_0a1b2c3d", "check_0a1b2c3e"]),
    },
    { name: "mariadb", version: "11.8.10", tried: true, counts: true },
  ];
  const report = makeTestReport({
    ...{ test: "conformance", tried: { collections: 0, relations: 0, actions: 0, requests: 1 } },
    ...{ untested: [], setups, found: [], secrets: [] },
  });
  assert.equal(
    showTestReport(report),
    `conformance: passed
  postgres 16.15    tried: a process was stopped, and its database may be left. Its name begins with check_0a1b2c3d or check_0a1b2c3e
  mariadb 11.8.10   tried
`,
  );
});

test("S-053.3: PostgreSQL and MariaDB are enough to pass, and it says that there was no Galera", () => {
  const tried = [
    { name: "postgres", version: "16.15", tried: true, counts: true },
    { name: "mariadb", version: "11.8.10", tried: true, counts: true },
  ];
  const { result, setups } = makeTestReport({
    ...{ test: "conformance", tried: { collections: 0, relations: 0, actions: 0, requests: 1 } },
    ...{ untested: [], setups: [...tried, ...missing(tried)], found: [], secrets: [] },
  });
  assert.equal(result, "passed");
  assert.deepEqual(setups[2], noGalera);
});
